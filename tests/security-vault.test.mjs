import { test } from "node:test";
import assert from "node:assert/strict";
import { blank } from "../lib/ledger.ts";
import { base64 } from "../lib/files.ts";
import {
  clearUnlockGuard,
  createRecoveryShare,
  createRecoverySlot,
  commitDeviceUpdate,
  enrollPinSlot,
  exportDeviceRecords,
  hasPinSlot,
  prepareDeviceUpdate,
  readDeviceState,
  restoreDeviceRecords,
  decryptVault,
  deriveKey,
  deviceRecord,
  generateStrongPassphrase,
  readUnlockGuard,
  recordUnlockFailure,
  rekeyVaultPassphrase,
  saveVault,
  unlockWithPin,
  unlockWithRecoveryKey,
  unwrapRecoveryShare,
} from "../lib/vault.ts";
import { getEnrolledPasskeys, removePasskey } from "../lib/passkey.ts";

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
          const tx = { error: null, abort() { this.aborted = true; this.onabort?.(); } };
          const makeStore = name => {
            const map = stores[name];
            return {
              count(range) {
                const req = {};
                queueMicrotask(() => {
                  req.result = [...map.keys()].filter(k => k >= range.lower && k < range.upper).length;
                  req.onsuccess?.();
                });
                return req;
              },
              add(val, key) {
                assert.equal(map.has(key), false);
                return this.put(val, key);
              },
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
          queueMicrotask(() => { setTimeout(() => {if (!tx.aborted) tx.oncomplete?.();}, 2); });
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

test("conflicting document, chat and ledger updates preserve the earlier commit, and a fresh profile can restore the device library", async () => {
  const mem = installMemoryIndexedDb();
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const scope = base64(salt);
    const pass = "fictional-source-vault-123";
    const key = await deriveKey(pass,salt);
    const env = await saveVault(blank(),key,salt,null);
    const original = {id:"a".repeat(64), data:"ZmFrZQ=="};
    const index = [{id:original.id, name:"example.csv", outcomes:{row:"tx"}}];
    const staged = await prepareDeviceUpdate(scope,key,"document-index",null,index,original);
    const stale = await prepareDeviceUpdate(scope,key,"document-index",null,[],{...original,id:"b".repeat(64)});
    const updated = await saveVault(blank(),key,salt,env.revision,staged);
    await assert.rejects(saveVault(blank(),key,salt,updated.revision,stale), /another tab/);
    assert.equal(mem.stores.workspace.get("ledger").revision, updated.revision);
    assert.equal(mem.stores.deviceRecords.size, 2);
    assert.deepEqual(await deviceRecord(scope,"document-index",key),index);
    const chat = await readDeviceState(scope,"assistant-history",key);
    const late = await prepareDeviceUpdate(scope,key,"assistant-history",chat.version,["late reply"]);
    await deviceRecord(scope,"assistant-history",key,[]);
    await assert.rejects(commitDeviceUpdate(late),/another tab/);
    assert.deepEqual(await deviceRecord(scope,"assistant-history",key),[]);
    const file = await exportDeviceRecords(salt,key);
    const targetSalt = crypto.getRandomValues(new Uint8Array(16));
    const targetKey = await deriveKey("fictional-new-vault-456",targetSalt);
    mem.stores.workspace.clear();
    mem.stores.deviceRecords.clear();
    const target = await saveVault(blank(),targetKey,targetSalt,null);
    const restore = () => restoreDeviceRecords(file,pass,target,targetKey,new AbortController().signal);
    assert.equal(await restore(),3);
    assert.deepEqual(await deviceRecord(base64(targetSalt),"document-index",targetKey), index);
    assert.equal(await deviceRecord(base64(targetSalt),"original-"+original.id,targetKey),original.data);
    await assert.rejects(restore(), /empty device library/);
  } finally {mem.restore();}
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

    const renewed = await createRecoverySlot(rotated.envelope, pass2);
    const reset = await rekeyVaultPassphrase(rotated.envelope, {recoveryKey: renewed.recoveryKey}, pass1);
    const restoredKey = await deriveKey(pass1, reset.envelope.salt);
    assert.equal((await decryptVault(reset.envelope, restoredKey)).accounts[0].name, "Checking");
    assert.equal((await deviceRecord(base64(reset.envelope.salt), "assistant-history", restoredKey)).threadId, "t1");
    assert.equal(mem.stores.preferences.has("recovery/" + newScope), false);
  } finally {
    mem.restore();
  }
});

test("quick PIN unlocks vault and auto-wipes after 5 wrong attempts", async () => {
  const mem = installMemoryIndexedDb();
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const pass = "fictional-pin-vault-secret-123";
    const key = await deriveKey(pass, salt);
    const ledger = blank();
    ledger.accounts.push({ id: "acc-pin", name: "Savings", type: "bank", openingDate: "2026-01-01", opening: 5000 });
    const env = await saveVault(ledger, key, salt, null);
    const scope = base64(salt);

    await enrollPinSlot(env, pass, "482910");
    assert.equal((await hasPinSlot(scope))?.remainingAttempts, 5);
    const unlocked = await unlockWithPin(env, "482910");
    assert.equal((await decryptVault(env, unlocked)).accounts[0].name, "Savings");

    for (let i = 1; i <= 4; i++) {
      await assert.rejects(unlockWithPin(env, "000000"), /attempts? left/);
      assert.equal((await hasPinSlot(scope))?.remainingAttempts, 5 - i);
    }
    await assert.rejects(unlockWithPin(env, "000000"), /removed after 5 failed attempts/);
    assert.equal(await hasPinSlot(scope), undefined);
    assert.equal(mem.stores.preferences.has("pin/" + scope), false);
  } finally {
    mem.restore();
  }
});

test("recovery share unwraps with recovery PIN and rekeys via unlockedKey", async () => {
  const mem = installMemoryIndexedDb();
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const pass1 = "fictional-share-vault-123";
    const key1 = await deriveKey(pass1, salt);
    const ledger = blank();
    ledger.accounts.push({ id: "acc-share", name: "Wallet", type: "cash", openingDate: "2026-01-01", opening: 100 });
    const env1 = await saveVault(ledger, key1, salt, null);
    const oldScope = base64(salt);
    await enrollPinSlot(env1, pass1, "1357");

    const share = await createRecoveryShare(env1, pass1, "246810");
    await assert.rejects(unwrapRecoveryShare(env1, share, "999999", true), /Recovery PIN did not match/);
    const recoveredKey = await unwrapRecoveryShare(env1, share, "246810", true);

    const rotated = await rekeyVaultPassphrase(env1, { unlockedKey: recoveredKey }, "fictional-new-passphrase-789");
    assert.notEqual(base64(rotated.envelope.salt), oldScope);
    assert.equal(mem.stores.preferences.has("pin/" + oldScope), false);
    assert.equal((await decryptVault(rotated.envelope, rotated.key)).accounts[0].name, "Wallet");
  } finally {
    mem.restore();
  }
});

test("multi-passkey list supports legacy single slot and selective removal", async () => {
  const mem = installMemoryIndexedDb();
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const scope = base64(salt);
    mem.stores.preferences.set("passkey/" + scope, {
      version: 1, credentialId: "cred-1", wrappedKey: "k1", iv: "iv1", salt: scope, createdAt: "2026-01-01T00:00:00Z", label: "Laptop"
    });
    assert.equal((await getEnrolledPasskeys(scope)).length, 1);

    mem.stores.preferences.set("passkey/" + scope, [
      { version: 1, credentialId: "cred-1", wrappedKey: "k1", iv: "iv1", salt: scope, createdAt: "2026-01-01T00:00:00Z", label: "Laptop" },
      { version: 1, credentialId: "cred-2", wrappedKey: "k2", iv: "iv2", salt: scope, createdAt: "2026-01-02T00:00:00Z", label: "Phone" },
    ]);
    assert.equal((await getEnrolledPasskeys(scope)).length, 2);
    await removePasskey(scope, "cred-1");
    const remaining = await getEnrolledPasskeys(scope);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].label, "Phone");
  } finally {
    mem.restore();
  }
});
