import test from "node:test";
import assert from "node:assert/strict";
import {blank} from "../lib/ledger.ts";
import {paymentCoverage} from "../lib/finance.ts";

function scheduled(amounts) {
  const ledger = blank();
  ledger.accounts.push({id:"bank", type:"bank", opening:400, openingDate:"2026-01-01", name:"Bank"});
  ledger.transactions = amounts.map((amount,i) => ({
    id:String(i), type:"expense", date:"2026-12-31", accountId:"bank", amount, category:"Food", note:"Scheduled"
  }));
  return ledger;
}

test("coverage includes all payments, even beyond the four-row preview and across a year boundary", () => {
  const ledger = scheduled([100,100,100,100,600,500]);
  ledger.transactions[4].date = "2027-01-12";
  ledger.transactions[5].date = "2027-01-13";
  const result = paymentCoverage(ledger,"2026-12-30",40000);
  assert.equal(result.end, "2027-01-12");
  assert.equal(result.payments.length, 5);
  assert.equal(result.due, 100000);
  assert.equal(result.coverage, 40);
  assert.equal(result.shortfall, 60000);
  assert.equal(paymentCoverage(ledger,"2026-12-30",99999).coverage, 99);
  assert.equal(paymentCoverage(ledger,"2026-12-30",100000).coverage, 100);
  assert.equal(paymentCoverage(ledger,"2026-12-30",-1).coverage, 0);
  assert.equal(paymentCoverage(scheduled([]),"2026-12-30",0).coverage, null);
});

test("a scheduled card purchase is separate from immediate cash commitments", () => {
  const ledger = scheduled([100,200]);
  ledger.accounts.push({id:"card", type:"credit", opening:0, openingDate:"2026-01-01", name:"Card"});
  ledger.transactions[1].accountId = "card";
  const result = paymentCoverage(ledger,"2026-12-30",2900);
  assert.equal(result.charges.length, 1);
  assert.equal(result.due, 10000);
  assert.equal(result.coverage, 29);
});
