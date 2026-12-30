import test from "node:test";
import assert from "node:assert/strict";
import {assistantFact} from "../lib/assistant.ts";
import {blank, displayPeriod} from "../lib/ledger.ts";
import {budgetLimits, categoryTotals, cashMetrics, netWorthMetrics, paymentCoverage, periodActivity} from "../lib/finance.ts";

function scheduled(amounts) {
  const ledger = blank();
  ledger.accounts.push({id:"bank", type:"bank", opening:400, openingDate:"2026-01-01", name:"Bank"});
  ledger.transactions = amounts.map((amount,i) => ({
    id:String(i), type:"expense", date:"2026-12-31", accountId:"bank", amount, category:"Food", note:"Scheduled"
  }));
  return ledger;
}

test("rollover carries each category independently across refunds and dated reversals", () => {
  const ledger = scheduled([80, 120]);
  ledger.settings.dailyV6 = {rollover: true, rolloverMonths: 1};
  ledger.budgets["2026-12"] = {expense: {Food: 100, Travel: 100}};
  ledger.budgets["2027-01"] = {expense: {Food: 90, Travel: 90}};
  ledger.transactions[1].category = "Travel";
  ledger.transactions.push({...ledger.transactions[0], id: "refund", type: "refund", amount: 30});
  ledger.settings.paymentReversals = [{id: "undo", date: "2026-12-31", transactionId: "0", amount: 80}];
  const totals = categoryTotals(ledger, "2026-12", "2027-01-01");
  assert.equal(totals.expense.get("Food"), -3000);
  assert.equal(totals.expense.get("Travel"), 12000);
  const limits = budgetLimits(ledger, "2027-01", "2027-01-01", ["Food", "Travel"]);
  assert.deepEqual([...limits], [["Food", 22000], ["Travel", 7000]]);
});

test("card EMI cash follows split payments and their reversals across reporting periods", () => {
  const ledger = scheduled([]);
  ledger.accounts.push({id: "card", type: "credit", opening: 0, openingDate: "2026-01-01", name: "Card"});
  ledger.loans.push({id: "loan", title: "Laptop", category: "Shopping", kind: "credit", cardId: "card",
    financed: 600, emi: 300, installments: 2, previouslyPaid: 0, firstDue: "2026-11-15"});
  ledger.settings.cardStatements = ["2026-11", "2026-12"].map((month, index) => ({
    id: "st" + index, cardId: "card", statementDate: month + "-01", dueDate: month + "-15", billAmount: index ? 600 : 1000
  }));
  ledger.settings.statementEmiLinks = [0, 1].map(index => ({
    id: "link" + index, loanId: "loan", statementId: "st" + index, installment: index + 1, amount: 300
  }));
  ledger.transactions.push({id: "payment", type: "cardPayment", date: "2026-12-10", accountId: "bank", toId: "card", amount: 800});
  ledger.settings.cardPaymentAllocations = [500, 300].map((amount, index) => ({
    id: "allocation" + index, transactionId: "payment", statementId: "st" + index, amount
  }));
  ledger.settings.paymentReversals = [{id: "reversal", transactionId: "payment", date: "2027-01-02", amount: 800}];
  assert.equal(cashMetrics(ledger, "2026-12", "2027-01-05").cardEmiPaid, 30000);
  assert.equal(cashMetrics(ledger, "2027-01", "2027-01-05").cardEmiPaid, -30000);
});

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

test("Assistant uses the same active cycle as Dashboard and the configured month for reports", () => {
  const ledger = scheduled([100]);
  ledger.settings.salary = {enabled:true, day:20, amount:5000, accountId:"bank"};
  ledger.transactions[0].date = "2026-11-25";
  const month = "2026-12";
  const asOf = "2026-12-10";
  const period = displayPeriod(ledger, month, asOf);
  const active = cashMetrics(ledger,month,asOf,period);
  const report = cashMetrics(ledger,month,asOf);
  const dashboard = assistantFact(ledger,"Overview","overview",month,asOf);
  const monthly = assistantFact(ledger,"Monthly report","report",month,asOf);
  assert.equal(active.start,"2026-11-20");
  assert.equal(active.asOf,asOf);
  assert.equal(active.spending,10000);
  assert.equal(report.spending,0);
  assert.equal(dashboard.values.spending,active.spending);
  assert.equal(monthly.values.spending,report.spending);
  assert.equal(monthly.start,report.start);
  assert.equal(dashboard.values.netWorth,netWorthMetrics(ledger,asOf).worth);
  assert.deepEqual(periodActivity(ledger,period,asOf).posted,active.posted);
});
