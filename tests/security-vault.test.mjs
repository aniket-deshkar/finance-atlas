import { test } from "node:test";
import assert from "node:assert/strict";
import { blank } from "../lib/ledger.ts";
import { base64 } from "../lib/files.ts";
import {
  clearUnlockGuard,
  createRecoverySlot,
  decryptVault,
  deriveKey,
  deviceRecord,
  generateStrongPassphrase,
  readUnlockGuard,
  recordUnlockFailure,
  rekeyVaultPassphrase,
  saveVault,
  unlockWithRecoveryKey,
} from "../lib/vault.ts";

function installMemoryIndexedDb() {
  const originalDb = globalThis.indexedDB;
  const originalRange = globalThis.IDBKeyRange;
  const originalSession = globalThis.sessionStorage;
  const stores = {
    workspace: new Map(),
    preferences: new Map(),
    snapshots: new Map(),
    deviceRecords: new Map(),
  };

  globalThis.sessionStorage = {
    _data: new Map(),
    getItem(k) { return this._data.get(k) ?? null; },
    setItem(k, v) { this._data.set(k, String(v)); },
    removeItem(k) { this._data.delete(k); },
  };
  globalThis.IDBKeyRange = {
    bound: (lower, upper) => ({ lower, upper }),
  };
  globalThis.indexedDB = {
    open() {
      const open = {};
      const db = {
        close() {},
        transaction(names) {
          const tx = { error: null };
          const makeStore = name => {
            const map = stores[name];
            return {
              get(key) {
                const req = {};
                queueMicrotask(() => { req.result = map.get(key); req.onsuccess?.(); });
                return req;
              },
              put(val, key) {
                const req = {};
                queueMicrotask(() => { map.set(key, val); req.onsuccess?.(); });
                return req;
              },
              delete(key) {
                const req = {};
                queueMicrotask(() => { map.delete(key); req.onsuccess?.(); });
                return req;
              },
              openCursor(range) {
                const req = {};
                const matches = [...map.entries()].filter(([k]) => !range || (k >= range.lower && k < range.upper));
                let idx = 0;
                const next = () => {
                  queueMicrotask(() => {
                    if (idx < matches.length) {
                      const [key, value] = matches[idx++];
                      req.result = { key, value, continue: next };
                    } else {
                      req.result = null;
                    }
                    req.onsuccess?.();
                  });
                };
                next();
                return req;
              },
            };
          };
          tx.objectStore = name => makeStore(name);
          queueMicrotask(() => { setTimeout(() => tx.oncomplete?.(), 2); });
          return tx;
        },
      };
      queueMicrotask(() => { open.result = db; open.onsuccess?.(); });
      return open;
    },
  };

  return {
    stores,
    restore() {
      globalThis.indexedDB = originalDb;
      globalThis.IDBKeyRange = originalRange;
      globalThis.sessionStorage = originalSession;
    },
  };
}

test("generateStrongPassphrase meets entropy and length rules", () => {
  const sample = generateStrongPassphrase();
  assert.ok(sample.length >= 22);
  assert.match(sample, /[A-Z]/);
  assert.match(sample, /[a-z]/);
  assert.match(sample, /\d/);
  assert.match(sample, /[!@#%]/);
});

test("brute-force guard escalates cooldown after 5 failed attempts and resets on unlock", async () => {
  const mem = installMemoryIndexedDb();
  try {
    for (let i = 1; i <= 4; i++) {
      const g = await recordUnlockFailure();
      assert.equal(g.failures, i);
      assert.equal(g.lockedUntil, 0);
    }
    const fifth = await recordUnlockFailure();
    assert.equal(fifth.failures, 5);
    assert.ok(fifth.lockedUntil > Date.now());
    await clearUnlockGuard();
    const reset = await readUnlockGuard();
    assert.equal(reset.failures, 0);
    assert.equal(reset.lockedUntil, 0);
  } finally {
    mem.restore();
  }
});

test("recovery key wraps/unwraps vault key and rekeyVaultPassphrase rotates ledger and device records atomically", async () => {
  const mem = installMemoryIndexedDb();
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const pass1 = "fictional-initial-passphrase-123";
    const key1 = await deriveKey(pass1, salt);
    const ledger = blank();
    ledger.accounts.push({ id: "acc-1", name: "Checking", type: "bank", openingDate: "2026-01-01", opening: 0 });
    const env1 = await saveVault(ledger, key1, salt, null);
    const oldScope = base64(salt);
    await deviceRecord(oldScope, "assistant-history", key1, { version: 1, threadId: "t1", turns: [{ role: "user", text: "Hi" }] });
    mem.stores.preferences.set("passkey/" + oldScope, { version: 1, salt: oldScope });

    const { recoveryKey } = await createRecoverySlot(env1, pass1);
    assert.match(recoveryKey, /^ATLAS-[0-9A-Z]{4}-/);
    await assert.rejects(unlockWithRecoveryKey(env1, "ATLAS-0000-0000-0000-0000-0000-0000"));
    const recoveredKey = await unlockWithRecoveryKey(env1, recoveryKey);
    const recoveredLedger = await decryptVault(env1, recoveredKey);
    assert.equal(recoveredLedger.accounts[0].name, "Checking");

    const pass2 = "fictional-rotated-passphrase-456";
    await assert.rejects(rekeyVaultPassphrase(env1, "wrong-passphrase", pass2), /Current passphrase is incorrect/);
    const rotated = await rekeyVaultPassphrase(env1, pass1, pass2);
    const newScope = base64(rotated.envelope.salt);
    assert.notEqual(newScope, oldScope);
    assert.equal(mem.stores.preferences.has("passkey/" + oldScope), false);
    assert.equal(mem.stores.preferences.has("recovery/" + oldScope), false);
    assert.equal(mem.stores.deviceRecords.has(oldScope + "/assistant-history"), false);
    const migratedHistory = await deviceRecord(newScope, "assistant-history", rotated.key);
    assert.equal(migratedHistory.threadId, "t1");
  } finally {
    mem.restore();
  }
});
