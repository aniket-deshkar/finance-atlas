import {test} from "node:test";
import assert from "node:assert/strict";
import {deriveKey, exportDeviceRecords, hasDeviceRecords, restoreDeviceRecords} from "../lib/vault.ts";

test("device library availability is read-only, scoped, and reports storage failures", async () => {
  const originalDb = globalThis.indexedDB, originalRange = globalThis.IDBKeyRange;
  const salts = [new Uint8Array(16).fill(1), new Uint8Array(16).fill(2)];
  const scopes = salts.map(salt => Buffer.from(salt).toString("base64"));
  const keys = [scopes[0] + "/assistant-history"];
  let failure = false, closed = 0;
  globalThis.IDBKeyRange = {bound: (lower, upper, lowerOpen, upperOpen) => ({lower, upper, lowerOpen, upperOpen})};
  globalThis.indexedDB = {open() {
    const open = {};
    const db = {close() {closed++;}, transaction(store, mode) {
      assert.equal(store, "deviceRecords");
      assert.equal(mode, "readonly");
      const tx = {error: null, objectStore() {return {count(range) {
        const request = {};
        queueMicrotask(() => {
          if (failure) {tx.error = Error("synthetic storage failure");tx.onerror();return;}
          request.result = keys.filter(key => key >= range.lower && key < range.upper).length;
          tx.oncomplete();
        });
        return request;
      }}}};
      return tx;
    }};
    queueMicrotask(() => {open.result = db;open.onsuccess();});
    return open;
  }};
  try {
    assert.equal(await hasDeviceRecords(salts[0]), true);
    assert.equal(await hasDeviceRecords(salts[1]), false);
    failure = true;
    await assert.rejects(hasDeviceRecords(salts[0]), /synthetic storage failure/);
    assert.deepEqual(keys, [scopes[0] + "/assistant-history"]);
    assert.equal(closed, 3);
  } finally {globalThis.indexedDB = originalDb;globalThis.IDBKeyRange = originalRange;}
});

test("an oversized device library is rejected before export", async () => {
  const originalDb = globalThis.indexedDB, originalRange = globalThis.IDBKeyRange;
  const salt = new Uint8Array(16).fill(3), scope = Buffer.from(salt).toString("base64");
  globalThis.IDBKeyRange = {bound: (lower, upper) => ({lower, upper})};
  globalThis.indexedDB = {open() {
    const request = {};
    const db = {close() {}, transaction() {
      const tx = {abort() {queueMicrotask(() => tx.onabort());}, objectStore() {return {openCursor() {
        const cursor = {};
        queueMicrotask(() => {
          cursor.result = {key: scope + "/assistant-history", value: {data: new ArrayBuffer(30_000_001)}, continue() {throw Error("unexpected continuation");}};
          cursor.onsuccess();
        });
        return cursor;
      }}}};
      return tx;
    }};
    queueMicrotask(() => {request.result = db;request.onsuccess();});
    return request;
  }};
  try {await assert.rejects(exportDeviceRecords(salt, {}), /exceeds the supported backup size/);}
  finally {globalThis.indexedDB = originalDb;globalThis.IDBKeyRange = originalRange;}
});

test("interrupted device restore does not retry and can have an unknown committed outcome", async () => {
  const originalDb = globalThis.indexedDB, originalRange = globalThis.IDBKeyRange;
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey("synthetic-source-passphrase", salt);
  const b64 = bytes => Buffer.from(bytes).toString("base64");
  const payload = new TextEncoder().encode(JSON.stringify([{id:"assistant-history", json:"[]"}]));
  const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM", iv, additionalData:new TextEncoder().encode("finance-atlas-device-backup-v1")}, key, payload);
  const archive = JSON.stringify({format:"finance-atlas-device-backup-v1", salt:b64(salt), iv:b64(iv), ciphertext:b64(ciphertext)});
  const target = {version:1, revision:"synthetic-revision", salt, iv, ciphertext:new ArrayBuffer(1)};
  const abortedBefore = new AbortController();abortedBefore.abort();
  await assert.rejects(restoreDeviceRecords(archive, "synthetic-source-passphrase", target, key, abortedBefore.signal), {name:"AbortError"});
  const interrupted = new AbortController(), added = [];
  globalThis.IDBKeyRange = {bound: (lower, upper) => ({lower, upper})};
  globalThis.indexedDB = {open() {
    const request = {};
    const db = {close() {}, transaction() {
      const tx = {objectStore(name) {
        if (name === "workspace") return {get: () => ({result:{revision:target.revision}})};
        return {count() {const count = {result:0};queueMicrotask(() => {count.onsuccess();queueMicrotask(() => tx.oncomplete());});return count;},
          add(value, id) {added.push({id, value});interrupted.abort();}};
      }};
      return tx;
    }};
    queueMicrotask(() => {request.result = db;request.onsuccess();});
    return request;
  }};
  try {
    const restored = await restoreDeviceRecords(archive, "synthetic-source-passphrase", target, key, interrupted.signal);
    assert.equal(restored, 1);
    assert.equal(added.length, 1, "the transaction may commit before interruption is observed");
    assert.throws(() => interrupted.signal.throwIfAborted(), {name:"AbortError"});
    assert.equal(added.length, 1, "no automatic retry occurs");
  } finally {globalThis.indexedDB = originalDb;globalThis.IDBKeyRange = originalRange;}
});
