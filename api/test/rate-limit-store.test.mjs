import test from "node:test";
import assert from "node:assert/strict";
import {createFirestoreRateLimitStore, decodeRateLimitSecret} from "../rate-limit-store.mjs";

class MemoryFirestore {
  records = new Map();
  queue = Promise.resolve();
  collection(name) {
    return {doc: id => ({key: `${name}/${id}`})};
  }
  runTransaction(action) {
    const run = this.queue.then(async () => {
      const writes = new Map();
      const result = await action({
        get: async reference => {
          const value = writes.get(reference.key) ?? this.records.get(reference.key);
          return {exists: value !== undefined, get: field => value?.[field]};
        },
        set: (reference, value) => writes.set(reference.key, value)
      });
      for (const [key, value] of writes) this.records.set(key, value);
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const secret = Buffer.alloc(32, 0x4a);
const call = (store, key, window) => new Promise((resolve, reject) =>
  store.incr(key, (error, result) => error ? reject(error) : resolve(result), window, 90));

test("Firestore counters are atomic and shared by independent API instances", async () => {
  let now = 1_800_000_000_123;
  const db = new MemoryFirestore();
  const Store = createFirestoreRateLimitStore({db, secret, now: () => now});
  const first = new Store(), second = new Store();
  const results = await Promise.all(Array.from({length: 32}, (_, index) => call(index % 2 ? first : second, "203.0.113.8|/v1/ai/chat", 60_000)));
  assert.equal(Math.max(...results.map(result => result.current)), 32);
  assert.equal(db.records.size, 1);
  assert.equal([...db.records.values()][0].count, 32);
  now += 60_000;
  assert.equal((await call(second, "203.0.113.8|/v1/ai/chat", 60_000)).current, 1);
  assert.equal(db.records.size, 2);
});

test("window records contain only a digest, count, and expiry timestamps", async () => {
  const db = new MemoryFirestore();
  const Store = createFirestoreRateLimitStore({db, secret, now: () => 1_800_000_000_000});
  await call(new Store(), "198.51.100.42|/v1/vault|authorization=private-token", 60_000);
  const [[id, record]] = db.records;
  assert.match(id, /^atlasRateLimits\/[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(record).sort(), ["count", "expiresAt", "resetAt"]);
  assert.equal(record.count, 1);
  assert.equal(record.resetAt.getTime(), 1_800_000_060_000);
  assert.equal(record.expiresAt.getTime(), 1_800_000_120_000);
  const serialized = JSON.stringify([...db.records]);
  assert.equal(serialized.includes("198.51.100.42"), false);
  assert.equal(serialized.includes("private-token"), false);
});

test("route keys produce independent fixed-window counters", async () => {
  const db = new MemoryFirestore();
  const Store = createFirestoreRateLimitStore({db, secret, now: () => 1_800_000_000_000});
  const store = new Store();
  assert.equal((await call(store, "203.0.113.8|/v1/market/quotes", 60_000)).current, 1);
  assert.equal((await call(store, "203.0.113.8|/v1/vault", 60_000)).current, 1);
  assert.equal(db.records.size, 2);
});

test("the HMAC secret must be canonical base64url encoding of 256 bits", () => {
  const encoded = secret.toString("base64url");
  assert.equal(decodeRateLimitSecret(encoded).length, 32);
  for (const invalid of [undefined, "", "!".repeat(43), encoded + "=", Buffer.alloc(16).toString("base64url")])
    assert.throws(() => decodeRateLimitSecret(invalid), /256-bit rate-limit secret/);
  const db = new MemoryFirestore();
  assert.throws(() => createFirestoreRateLimitStore({db, secret: undefined}), /256-bit rate-limit secret/);
  assert.throws(() => createFirestoreRateLimitStore({db, secret: "invalid"}), /256-bit rate-limit secret/);
});

test("store failures surface only a generic fail-closed 503", async () => {
  const db = {collection: () => ({doc: id => ({id})}), runTransaction: async () => {throw Error("private database detail");}};
  const Store = createFirestoreRateLimitStore({db, secret});
  await assert.rejects(call(new Store(), "peer|route", 60_000), error => {
    assert.equal(error.statusCode, 503);
    assert.equal(error.code, "ATLAS_RATE_LIMIT_STORE_UNAVAILABLE");
    assert.equal(error.message.includes("private database detail"), false);
    return true;
  });
});
