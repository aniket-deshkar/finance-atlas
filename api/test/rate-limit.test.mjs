import test from "node:test";
import assert from "node:assert/strict";
import {createApi} from "../app.mjs";
import {createFirestoreRateLimitStore} from "../rate-limit-store.mjs";

class MemoryFirestore {
  records = new Map();
  queue = Promise.resolve();
  collection(name) { return {doc: id => ({key: `${name}/${id}`})}; }
  runTransaction(action) {
    const run = this.queue.then(async () => {
      const writes = new Map();
      const result = await action({
        get: async ref => {
          const data = writes.get(ref.key) ?? this.records.get(ref.key);
          return {exists: data !== undefined, get: key => data?.[key]};
        },
        set: (ref, data) => writes.set(ref.key, data)
      });
      for (const [key, data] of writes) this.records.set(key, data);
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

const secret = Buffer.alloc(32, 0x5c);
const owner = {authorization: "Bearer synthetic.owner.token"};
const validKey = Buffer.alloc(32, 0x31).toString("base64url");
const build = ({db = new MemoryFirestore(), storage = {}, cloud, market, now = () => 1_800_000_000_123} = {}) => {
  const Store = createFirestoreRateLimitStore({db, secret, now});
  return createApi({ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), storage,
    cloud, market, rateLimitStore: Store});
};

test("market requests share the four-per-minute route bucket across API instances", async t => {
  let providerCalls = 0;
  const market = {dhanToken: "synthetic-token", fetcher: async () => {
    providerCalls++;
    return new Response(JSON.stringify({close: [10.54], timestamp: [Math.floor(Date.now() / 1000)]}));
  }};
  const db = new MemoryFirestore();
  const storage = {read: async () => null};
  const first = await build({db, market, storage}), second = await build({db, market, storage});
  t.after(async () => {await first.close(); await second.close();});
  const request = app => app.inject({method: "POST", url: "/v1/market/quotes", headers: owner,
    payload: {instruments: [{id: "synthetic", kind: "Equity", code: "123"}]}});
  for (let index = 0; index < 3; index++) assert.equal((await request(first)).statusCode, 200);
  assert.equal((await request(second)).statusCode, 200);
  const blocked = await request(first);
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.headers["retry-after"], /^[1-9]\d*$/);
  assert.equal(providerCalls, 4);
  assert.equal((await first.inject({method: "GET", url: "/v1/vault", headers: owner})).statusCode, 404,
    "an exhausted quote bucket does not block a different route");
});

test("forwarded address headers cannot bypass route limits", async t => {
  const db = new MemoryFirestore();
  const api = await build({db, market: {fetcher: async () => new Response("123;AAA;;Synthetic;10.54;03-Nov-2026")}});
  t.after(() => api.close());
  const request = address => api.inject({method: "POST", url: "/v1/market/quotes", headers: {
    ...owner, "x-forwarded-for": address
  }, payload: {instruments: [{id: "synthetic", kind: "Mutual fund", code: "123"}]}});
  for (const address of ["192.0.2.2", "198.51.100.7", "203.0.113.9", "192.0.2.44"])
    assert.equal((await request(address)).statusCode, 200);
  assert.equal((await request("198.51.100.200")).statusCode, 429);
});

test("the global ninety-per-minute limit is shared and health probes bypass it", async t => {
  const db = new MemoryFirestore();
  const first = await build({db, storage: {read: async () => null}});
  const second = await build({db, storage: {read: async () => null}});
  t.after(async () => {await first.close(); await second.close();});
  for (let index = 0; index < 90; index++) {
    const response = await (index % 2 ? first : second).inject({method: "GET", url: "/v1/vault", headers: owner});
    assert.equal(response.statusCode, 404);
  }
  const blocked = await second.inject({method: "GET", url: "/v1/vault", headers: owner});
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.headers["retry-after"], /^[1-9]\d*$/);
  assert.equal((await second.inject({url: "/health"})).statusCode, 200);
  assert.equal((await first.inject({url: "/healthz"})).statusCode, 200);
});

test("limiter outages fail closed before provider, token, or sync writes while health remains available", async t => {
  const db = {collection: () => ({doc: id => ({id})}), runTransaction: async () => {throw Error("sensitive database endpoint");}};
  let providerCalls = 0, tokenCalls = 0, syncWrites = 0;
  const api = await build({db,
    market: {fetcher: async () => {providerCalls++; return new Response("");}},
    cloud: {sync: {head: async () => null, read: async () => null, put: async () => {syncWrites++; return {status: "saved"};}},
      pairing: {store: async () => {}, consume: async () => false, token: async () => {tokenCalls++; return "synthetic";}}}
  });
  t.after(() => api.close());
  const quote = await api.inject({method: "POST", url: "/v1/market/quotes", headers: owner,
    payload: {instruments: [{id: "synthetic", kind: "Mutual fund", code: "123"}]}});
  const exchange = await api.inject({method: "POST", url: "/v1/auth/desktop/exchange",
    payload: {code: validKey, verifier: validKey}});
  const sync = await api.inject({method: "PUT", url: "/v1/sync/snapshots/2c8d72ab-a0e1-462c-870f-4192a186f4dd",
    headers: {...owner, "content-type": "application/octet-stream", "x-atlas-base": "none",
      "x-atlas-salt": Buffer.alloc(16).toString("base64"), "x-atlas-iv": Buffer.alloc(12).toString("base64")}, payload: Buffer.alloc(32)});
  for (const response of [quote, exchange, sync]) {
    assert.equal(response.statusCode, 503);
    assert.match(response.json().error, /service unavailable/i);
    assert.equal(response.body.includes("sensitive database endpoint"), false);
  }
  assert.equal(providerCalls, 0);
  assert.equal(tokenCalls, 0);
  assert.equal(syncWrites, 0);
  assert.equal((await api.inject({url: "/health"})).statusCode, 200);
});

test("API startup requires a shared store when limiting is enabled", async () => {
  await assert.rejects(createApi({ownerUid: "owner", verifyToken: async () => ({uid: "owner"}), storage: {}}),
    /shared API rate-limit store/);
});
