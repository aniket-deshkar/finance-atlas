import test from "node:test";
import assert from "node:assert/strict";
import {syncDecision, syncStatus} from "../lib/sync-decision.ts";

test("only a known common revision permits automatic replacement", () => {
  assert.equal(syncDecision("A", null, null), "upload");
  assert.equal(syncDecision("A", null, "B"), "conflict");
  assert.equal(syncDecision("A", "A", null), "missing");
  assert.equal(syncDecision("A", "A", "B"), "download");
  assert.equal(syncDecision("B", "A", "A"), "upload");
  assert.equal(syncDecision("B", "A", "C"), "conflict");
  assert.equal(syncDecision("B", "A", "B"), "current");
});

test("a confirmation is valid only for the current local revision", () => {
  assert.equal(syncStatus(true, false, false, false, "B", "A"), "Pending");
  assert.equal(syncStatus(true, false, false, false, "B", "B"), "Synced");
  assert.equal(syncStatus(true, true, false, false, "B", "B"), "Needs review");
  assert.equal(syncStatus(true, false, false, true, "B", "B"), "Sync failed");
  assert.equal(syncStatus(false, false, false, false, "B", "B"), "On this device");
});
