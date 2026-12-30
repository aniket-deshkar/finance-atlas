import assert from "node:assert/strict";
import test from "node:test";
import {reverseEntry} from "../lib/finance.ts";
import {addAccount, addEntry, blank, importLedger} from "../lib/ledger.ts";
import {orderedViews, sidebarPlacement, subtabsForView} from "../lib/navigation.ts";
import {putFinancialRecord} from "../lib/assets.ts";
import {buildCalendarIcs, buildUpiIntentUri} from "../lib/ics.ts";
import {parseQuickAdd, parseReceiptText} from "../lib/quick-add.ts";
import {
  anomalyFeed,
  debtOptimizerCompare,
  deriveBudgetPlan,
  evaluateScenario,
  expiryRadar,
  ledgerDoctorReport,
  mergeMerchantAlias,
  portfolioAnalytics,
  reconciliationAge,
  recurringCandidates,
  safeToSpendSummary,
  sharedBalances,
  subscriptionInsights,
  variableIncomeSummary,
  xirr,
} from "../lib/intelligence.ts";

const asOf = "2026-12-20";

test("duplicate alerts distinguish merchants and recurring suggestions exclude reversed payments", () => {
  let ledger = seedLedger();
  const expense = {type: "expense", accountId: "hdfc", date: asOf, amount: 100, category: "Food"};
  ledger = addEntry(ledger, {...expense, id: "a", note: "Bakery"}, asOf);
  ledger = addEntry(ledger, {...expense, id: "b", note: "Cafe"}, asOf);
  const duplicates = () => anomalyFeed(ledger, "2026-12", asOf).filter(alert => alert.kind === "duplicate").map(alert => alert.id);
  assert.deepEqual(duplicates(), []);
  ledger.transactions.push({...expense, id: "c", note: " Bakery "});
  assert.deepEqual(duplicates(), ["dup:c"]);
  ledger = reverseEntry(ledger, "a", asOf, "Wrong payment", asOf);
  assert.deepEqual(duplicates(), []);
  ledger = reverseEntry(ledger, "sub2", "2026-12-01", "Refunded", asOf);
  assert.ok(recurringCandidates(ledger, "2026-11-30").some(candidate => candidate.merchant === "Spotify"));
  assert.ok(!recurringCandidates(ledger, asOf).some(candidate => candidate.merchant === "Spotify"));
});

function seedLedger() {
  let l = blank();
  l = addAccount(l, {id: "hdfc", name: "HDFC Savings", type: "bank", opening: 80000, openingDate: "2026-01-01", messageEnding: "4821"});
  l = addAccount(l, {id: "card", name: "Axis Card", type: "credit", opening: 0, openingDate: "2026-01-01", limit: 100000, statementDay: 15, dueDay: 5, dueOffset: 1});
  l = addEntry(l, {id: "sal1", date: "2026-10-01", type: "income", amount: 90000, accountId: "hdfc", category: "Paycheck", note: "Salary Oct"}, asOf);
  l = addEntry(l, {id: "sal2", date: "2026-11-01", type: "income", amount: 110000, accountId: "hdfc", category: "Paycheck", note: "Salary Nov"}, asOf);
  l = addEntry(l, {id: "sub1", date: "2026-09-10", type: "expense", amount: 199, accountId: "hdfc", category: "Subscriptions", note: "Spotify"}, asOf);
  l = addEntry(l, {id: "sub2", date: "2026-10-10", type: "expense", amount: 199, accountId: "hdfc", category: "Subscriptions", note: "Spotify"}, asOf);
  l = addEntry(l, {id: "sub3", date: "2026-11-10", type: "expense", amount: 199, accountId: "hdfc", category: "Subscriptions", note: "Spotify"}, asOf);
  l = addEntry(l, {id: "nf1", date: "2026-11-12", type: "expense", amount: 149, accountId: "card", category: "Subscriptions", note: "Netflix", serviceId: "plan-nf"}, asOf);
  l = addEntry(l, {id: "nf2", date: "2026-12-12", type: "expense", amount: 199, accountId: "card", category: "Subscriptions", note: "Netflix", serviceId: "plan-nf"}, asOf);
  l = addEntry(l, {id: "trip1", date: "2026-12-14", type: "expense", amount: 3200, accountId: "card", category: "Other Expenses", note: "Hotel", person: "Aarav", collection: "goa-trip"}, asOf);
  l.settings = {
    ...l.settings,
    salary: {enabled: true, amount: 100000, accountId: "hdfc", day: 1, startMonth: "2026-01", weekend: "none"},
    servicePlans: [{
      id: "plan-nf", name: "Netflix", kind: "subscription", amount: 199, category: "Subscriptions", accountId: "card",
      dueDate: "2026-12-12", frequency: "monthly", active: true, policyEndDate: "2027-01-10", upiVpa: "netflix@icici",
      mandate: {enabled: true, expiry: "2026-12-10"}
    }],
  };
  l = putFinancialRecord(l, "holdings", {id: "h1", name: "Nifty 50", kind: "Mutual fund", symbol: "12345"});
  l = putFinancialRecord(l, "investmentEvents", {id: "e1", assetId: "h1", date: "2025-12-01", type: "Buy", units: 1000000, amount: 10000000});
  l = putFinancialRecord(l, "prices", {id: "p1", assetId: "h1", date: "2026-12-01", price: 112000000, source: "AMFI"});
  return importLedger(l);
}

test("NL quick-add & receipt OCR parse shorthand and never mutate ledger", () => {
  const ledger = seedLedger();
  const q1 = parseQuickAdd("500 swiggy lunch hdfc", ledger, asOf);
  assert.ok(q1);
  assert.equal(q1.draft.type, "expense");
  assert.equal(q1.draft.amount, 500);
  assert.equal(q1.draft.accountId, "hdfc");
  assert.equal(q1.draft.category, "Food");

  const q2 = parseQuickAdd("salary credited 52k into hdfc", ledger, asOf);
  assert.ok(q2);
  assert.equal(q2.draft.type, "income");
  assert.equal(q2.draft.amount, 52000);
  assert.equal(q2.draft.accountId, "hdfc");

  const ocr = parseReceiptText("SWIGGY INSTAMART\n19 Dec 2026\nGrand Total Rs. 645.00\nPaid via HDFC 4821", "receipt.jpg", ledger, asOf);
  assert.equal(ocr.draft.amount, 645);
  assert.equal(ocr.draft.date, "2026-12-19");
  assert.equal(ocr.draft.accountId, "hdfc");
});

test("ICS calendar export & UPI deep links respect privacy masking and VPA rules", () => {
  const ledger = seedLedger();
  const openIcs = buildCalendarIcs(ledger, asOf, {hideAmounts: false});
  assert.match(openIcs, /BEGIN:VCALENDAR/);
  assert.match(openIcs, /Netflix/);
  const maskedIcs = buildCalendarIcs(ledger, asOf, {hideAmounts: true});
  assert.doesNotMatch(maskedIcs, /199\.00/);

  assert.match(buildUpiIntentUri({pa: "merchant@okaxis", pn: "Merchant", am: 50000, tn: "Bill"}) || "", /^upi:\/\/pay\?pa=merchant/);
  assert.equal(buildUpiIntentUri({pa: "invalid-vpa", pn: "Test", am: 500}), null);
});

test("intelligence engine detects recurring candidates, price rises, shared balances, expiries, scenarios, and XIRR", () => {
  const ledger = seedLedger();
  const room = safeToSpendSummary(ledger, "2026-12", asOf);
  assert.ok(room.cashOnHand > 0);

  const rec = recurringCandidates(ledger, asOf);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].merchant, "Spotify");

  const subs = subscriptionInsights(ledger, asOf);
  assert.equal(subs[0].priceDelta, 5000);
  assert.equal(subs[0].mandateStatus, "expired");

  const radar = expiryRadar(ledger, asOf, 60);
  assert.ok(radar.some(item => item.source === "insurance" || item.source === "mandate"));

  const shared = sharedBalances(ledger, asOf);
  assert.equal(shared.find(s => s.kind === "person")?.netOwed, 320000);

  const recon = reconciliationAge(ledger, ledger.accounts[0], asOf);
  assert.equal(recon.tone, "stale");

  const anomalies = anomalyFeed(ledger, "2026-12", asOf);
  assert.ok(anomalies.some(a => a.kind === "price_rise"));

  const doc = ledgerDoctorReport(ledger, asOf);
  assert.ok(doc.some(d => d.id.startsWith("recon:")));

  const scen = evaluateScenario(ledger, "2026-12", asOf, {
    id: "s1", name: "Raise", salaryRaisePct: 10, oneTimeBonusMinor: 5000000, monthlyExpenseDeltaMinor: 0, newLoanEmiMinor: 0
  });
  assert.ok(scen.scenario12NetWorth > scen.base12NetWorth);

  const varInc = variableIncomeSummary(ledger, "2026-12", asOf);
  assert.equal(varInc.medianIncome, 10000000);

  const opt = debtOptimizerCompare(ledger, asOf, 9, 0, 200000);
  assert.equal(opt.cards.length, 1);

  const pAnalytics = portfolioAnalytics(ledger, asOf);
  assert.ok((pAnalytics.portfolioXirrPct ?? 0) > 5);
  assert.ok((xirr([{date: "2025-01-01", amount: -1000}, {date: "2026-01-01", amount: 1100}]) ?? 0) > 9);

  const merged = mergeMerchantAlias(ledger, "Spotify India", ["Spotify"]);
  assert.equal(merged.transactions.filter(t => t.note === "Spotify India").length, 3);

  const derived = deriveBudgetPlan(ledger, "2026-12", "50-30-20", asOf);
  assert.ok(Object.keys(derived.expense).length > 0);
});

test("navigation keeps Accounts standalone by default and honors user sidebar/subtab reorganization", () => {
  const ledger = blank();
  assert.equal(subtabsForView(ledger, "Accounts"), null);
  assert.equal(subtabsForView(ledger, "Transactions"), null);
  assert.ok((subtabsForView(ledger, "Debt & credit")?.items.length ?? 0) >= 2);

  const customized = {
    ...ledger,
    settings: {
      ...ledger.settings,
      uiCustomization: {
        sidebarSections: {debt: "primary", accounts: "wealth"},
        subtabGroups: {accounts: "wealth"},
        groupNames: {wealth: "My Assets"}
      }
    }
  };
  const available = orderedViews(customized);
  const placement = sidebarPlacement(customized, available);
  assert.ok(placement.primary.includes("Debt & credit"));
  assert.ok(placement.folders.find(f => f.id === "wealth")?.views.includes("Accounts"));
  assert.equal(placement.folders.find(f => f.id === "wealth")?.label, "My Assets");
  assert.ok(subtabsForView(customized, "Accounts")?.items.includes("Debt & credit"));
});
