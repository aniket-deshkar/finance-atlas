import test from "node:test";
import assert from "node:assert/strict";
import {createCloud} from "../cloud-store.mjs";

test("a lost response can be retried until another device advances the snapshot head", async () => {
  const first = {revision:"A", digest:"digest", salt:"salt", iv:"iv", size:42};
  let head = first;
  let committed = true;
  let deleted = false;
  const snapshot = {get: async () => ({data: () => committed ? first : undefined})};
  const root = {
    collection: () => ({doc: () => snapshot}),
    get: async () => ({get: () => head})
  };
  const db = {
    collection: () => ({doc: () => root}),
    runTransaction: async callback => callback({get: async ref =>
      ref === root ? {get: () => ({revision:"B"})} : {exists:true, data: () => first}})
  };
  const bucket = {file: () => ({save: async () => {}, delete: async () => {deleted = true;}})};
  const {sync} = createCloud({db, ownerUid:"test", bucket});
  const retry = () => sync.put(first, Buffer.alloc(42), null);
  assert.deepEqual(await retry(), {status:"replay", revision:"A"});
  head = {revision:"B"};
  assert.deepEqual(await retry(), {status:"conflict", revision:"B"});
  assert.equal((await sync.head()).revision, "B");

  // A concurrent A and then B commit between the preflight and the transaction.
  head = null;
  committed = false;
  assert.deepEqual(await retry(), {status:"conflict", revision:"B"});
  assert.equal(deleted, false);
});
