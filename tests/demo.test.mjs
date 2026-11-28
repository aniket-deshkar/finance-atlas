import test from "node:test";
import assert from "node:assert/strict";
import {demoLedger} from "../lib/demo.ts";
import {validateFinance} from "../lib/finance.ts";
import {today} from "../lib/ledger.ts";

test("fictional demo ledger can be loaded into the real finance workspace", () => {
  const ledger = validateFinance(demoLedger(), today());
  assert.equal(ledger.accounts.length, 2);
  assert.equal(ledger.transactions.length, 18);
  assert.ok(ledger.transactions.every(entry => ledger.accounts.some(account => account.id === entry.accountId)));
  assert.equal(ledger.goals[0].name, "International trip");
});
