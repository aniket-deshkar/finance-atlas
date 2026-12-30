import {financialYear, portfolio, unitsScale, vehicleReminders, workspaceRows} from "./assets.ts";
import {
  billRows,
  cardUsage,
  cashMetrics,
  categoryTotals,
  datesFor,
  debtRows,
  netPosition,
  netWorthMetrics,
  obligations,
  postedRows,
  salaryFunding,
  settingsV6,
  simulateDebt,
  sum,
} from "./finance.ts";
import {
  balance,
  dayShift,
  field,
  duplicateEntryKey,
  hasReversal,
  reversedIds,
  minor,
  money,
  monthShift,
  reportPeriod,
  row,
  rows,
  totals,
  validDate,
  type Account,
  type Entry,
  type Ledger,
  type Row,
} from "./ledger.ts";
import {canonicalMerchantName} from "./quick-add.ts";
import type {View} from "./navigation.ts";

export function safeToSpendSummary(ledger: Ledger, month: string, asOf: string) {
  const period = reportPeriod(ledger, month);
  const pos = netPosition(ledger, asOf);
  const reserve = minor(Number(settingsV6(ledger).reservedCash) || 0);
  const cash = cashMetrics(ledger, month, asOf, period);
  const daysLeft = Math.max(1, Math.round((Date.parse(period.end) - Date.parse(asOf)) / 86400000) + 1);
  const safeBeforeSalary = Math.max(0, pos.cash - reserve - cash.expectedOutflow);
  const dailyRoom = period.end < asOf ? 0 : Math.floor(safeBeforeSalary / daysLeft);
  return {
    safeBeforeSalary,
    dailyRoom,
    daysLeft,
    reserve,
    expectedOutflow: cash.expectedOutflow,
    cashOnHand: pos.cash,
    periodEnd: period.end,
  };
}

export function reconciliationAge(ledger: Ledger, account: Account, asOf: string) {
  const corrections = rows(account.balanceAdjustments)
    .map(item => field(item, "date"))
    .filter(d => validDate(d) && d <= asOf)
    .sort((a, b) => b.localeCompare(a));
  const lastDate = corrections[0] || account.openingDate;
  const days = Math.max(0, Math.round((Date.parse(asOf) - Date.parse(lastDate)) / 86400000));
  const tone: "fresh" | "aging" | "stale" = days <= 14 ? "fresh" : days <= 30 ? "aging" : "stale";
  const label = days === 0 ? "Confirmed today" : days === 1 ? "Confirmed yesterday" : `Confirmed ${days}d ago`;
  return {lastDate, days, tone, label};
}

export type RecurringCandidate = {
  id: string;
  merchant: string;
  accountId: string;
  category: string;
  amount: number;
  count: number;
  lastDate: string;
  nextEstimatedDate: string;
};

export function recurringCandidates(ledger: Ledger, asOf: string): RecurringCandidate[] {
  const existingNames = new Set(
    [...rows(ledger.settings.servicePlans), ...rows(ledger.settings.billRules)]
      .map(p => field(p, "name").trim().toLowerCase()),
  );
  const grouped = new Map<string, {merchant: string; accountId: string; category: string; entries: (Entry & {signed: number})[]}>();
  const reversed = reversedIds(ledger, asOf);
  const sixMonthsAgo = dayShift(asOf, -185);
  for (const entry of postedRows(ledger, sixMonthsAgo, asOf, asOf)) {
    if (entry.type !== "expense" || entry.reversal || reversed.has(entry.id) || entry.serviceId || entry.billId || entry.loanId) continue;
    const merchant = canonicalMerchantName(entry.note || "", ledger);
    if (!merchant || existingNames.has(merchant.toLowerCase())) continue;
    const key = `${merchant.toLowerCase()}|${entry.accountId}`;
    const bucket = grouped.get(key) ?? {merchant, accountId: entry.accountId, category: entry.category || "Subscriptions", entries: []};
    bucket.entries.push(entry);
    grouped.set(key, bucket);
  }
  const results: RecurringCandidate[] = [];
  for (const [id, bucket] of grouped) {
    if (bucket.entries.length < 3) continue;
    const sorted = bucket.entries.toSorted((a, b) => a.date.localeCompare(b.date));
    const latest = sorted.at(-1)!;
    const recentThree = sorted.slice(-3);
    const avg = sum(recentThree.map(e => e.signed)) / 3;
    const consistentAmt = recentThree.every(e => Math.abs(e.signed - avg) <= Math.max(2500, avg * 0.18));
    const d1 = Math.round((Date.parse(recentThree[1].date) - Date.parse(recentThree[0].date)) / 86400000);
    const d2 = Math.round((Date.parse(recentThree[2].date) - Date.parse(recentThree[1].date)) / 86400000);
    const monthlySpacing = d1 >= 18 && d1 <= 40 && d2 >= 18 && d2 <= 40;
    if (consistentAmt && monthlySpacing) {
      results.push({
        id,
        merchant: bucket.merchant,
        accountId: bucket.accountId,
        category: bucket.category,
        amount: latest.signed,
        count: sorted.length,
        lastDate: latest.date,
        nextEstimatedDate: dayShift(latest.date, Math.round((d1 + d2) / 2)),
      });
    }
  }
  return results.sort((a, b) => b.amount - a.amount);
}

export type SubscriptionInsight = {
  id: string;
  name: string;
  kind: string;
  accountId: string;
  amount: number;
  previousAmount: number | null;
  priceDelta: number;
  nextDate: string;
  frequency: string;
  unused: boolean;
  mandateStatus: "none" | "active" | "expired" | "mismatch";
  upiVpa: string;
};

export function subscriptionInsights(ledger: Ledger, asOf: string): SubscriptionInsight[] {
  const plans = rows(ledger.settings.servicePlans).filter(p => p.active !== false);
  const horizonEnd = dayShift(asOf, 90);
  const posted = postedRows(ledger, dayShift(asOf, -365), asOf, asOf);
  return plans.map(plan => {
    const id = field(plan, "id");
    const name = field(plan, "name");
    const planAmt = minor(plan.amount);
    const upcomingDates = datesFor(plan, asOf, horizonEnd, false);
    const linked = posted
      .filter(t => t.serviceId === id || t.billId === id || (t.note && name && canonicalMerchantName(t.note, ledger).toLowerCase() === name.toLowerCase()))
      .sort((a, b) => b.date.localeCompare(a.date));
    const latestPaid = linked[0];
    const priorPaid = linked[1];
    const previousAmount = latestPaid && priorPaid && latestPaid.signed !== priorPaid.signed
      ? priorPaid.signed
      : (latestPaid && latestPaid.signed !== planAmt && latestPaid.date >= dayShift(asOf, -45) ? latestPaid.signed : null);
    const priceDelta = previousAmount !== null ? planAmt - previousAmount : 0;
    const daysSinceLast = latestPaid ? Math.round((Date.parse(asOf) - Date.parse(latestPaid.date)) / 86400000) : 999;
    const unused = (field(plan, "kind") === "subscription" || field(plan, "category") === "Subscriptions") && linked.length > 0 && daysSinceLast > 50;
    const mandate = row(plan.mandate);
    const mandateEnabled = mandate.enabled === true || plan.autopay === true;
    const mandateExpiry = field(mandate, "expiry");
    let mandateStatus: SubscriptionInsight["mandateStatus"] = "none";
    if (mandateEnabled) {
      if (validDate(mandateExpiry) && mandateExpiry < asOf) mandateStatus = "expired";
      else if (latestPaid && latestPaid.date >= dayShift(asOf, -35) && !latestPaid.serviceId && !latestPaid.billId) mandateStatus = "mismatch";
      else mandateStatus = "active";
    }
    return {
      id,
      name,
      kind: field(plan, "kind") || "utility",
      accountId: field(plan, "accountId"),
      amount: planAmt,
      previousAmount,
      priceDelta,
      nextDate: upcomingDates[0] || field(plan, "dueDate"),
      frequency: field(plan, "frequency") || "monthly",
      unused,
      mandateStatus,
      upiVpa: field(plan, "upiVpa"),
    };
  });
}

export type ExpiryItem = {
  id: string;
  title: string;
  source: "insurance" | "vehicle" | "mandate";
  date: string;
  daysLeft: number;
  view: View;
  amount: number;
};

export function expiryRadar(ledger: Ledger, asOf: string, withinDays = 60): ExpiryItem[] {
  const end = dayShift(asOf, withinDays);
  const items: ExpiryItem[] = [];
  for (const plan of rows(ledger.settings.servicePlans)) {
    const id = field(plan, "id"), name = field(plan, "name");
    const expiry = field(plan, "policyEndDate");
    if (validDate(expiry) && expiry <= end && expiry >= dayShift(asOf, -14)) {
      items.push({
        id: `policy:${id}`,
        title: `${name} · policy renewal`,
        source: "insurance",
        date: expiry,
        daysLeft: Math.round((Date.parse(expiry) - Date.parse(asOf)) / 86400000),
        view: "Bills & policies",
        amount: minor(plan.amount || 0, 1_000_000_000_000),
      });
    }
    const mandateExpiry = field(row(plan.mandate), "expiry");
    if (validDate(mandateExpiry) && mandateExpiry <= end && mandateExpiry >= dayShift(asOf, -14)) {
      items.push({
        id: `mandate:${id}`,
        title: `${name} · UPI AutoPay mandate expires`,
        source: "mandate",
        date: mandateExpiry,
        daysLeft: Math.round((Date.parse(mandateExpiry) - Date.parse(asOf)) / 86400000),
        view: "Bills & policies",
        amount: minor(plan.amount || 0),
      });
    }
  }
  for (const veh of vehicleReminders(ledger, dayShift(asOf, -14), end)) {
    items.push({
      id: `vehicle:${veh.id}`,
      title: veh.name,
      source: "vehicle",
      date: veh.date,
      daysLeft: Math.round((Date.parse(veh.date) - Date.parse(asOf)) / 86400000),
      view: "Vehicles",
      amount: 0,
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

export type SharedBalance = {
  key: string;
  label: string;
  kind: "person" | "collection";
  netOwed: number;
  charges: number;
  repaid: number;
  entries: number;
};

export function sharedBalances(ledger: Ledger, asOf: string): SharedBalance[] {
  const buckets = new Map<string, SharedBalance>();
  for (const entry of postedRows(ledger, "0001-01-01", asOf, asOf)) {
    const person = field(entry, "person").trim();
    const collection = field(entry, "collection").trim();
    const pushBucket = (key: string, label: string, kind: "person" | "collection") => {
      const current = buckets.get(key) ?? {key, label, kind, netOwed: 0, charges: 0, repaid: 0, entries: 0};
      current.entries++;
      if (entry.type === "expense") {
        current.charges += entry.signed;
        current.netOwed += entry.signed;
      } else if (entry.type === "refund" || entry.type === "income") {
        current.repaid += entry.signed;
        current.netOwed -= entry.signed;
      }
      buckets.set(key, current);
    };
    if (person) pushBucket(`person:${person.toLowerCase()}`, person, "person");
    if (collection) pushBucket(`collection:${collection.toLowerCase()}`, `#${collection}`, "collection");
  }
  return [...buckets.values()].sort((a, b) => Math.abs(b.netOwed) - Math.abs(a.netOwed));
}

export function weeklyRecapSummary(ledger: Ledger, month: string, asOf: string) {
  const weekStart = dayShift(asOf, -6);
  const posted = postedRows(ledger, weekStart, asOf, asOf);
  const weekSpent = sum(posted.filter(t => t.type === "expense").map(t => t.signed));
  const weekIncome = sum(posted.filter(t => t.type === "income").map(t => t.signed));
  const merchants = new Map<string, number>();
  for (const item of posted) {
    if (item.type !== "expense") continue;
    const name = canonicalMerchantName(item.note || "", ledger) || item.category || "Other";
    merchants.set(name, (merchants.get(name) ?? 0) + item.signed);
  }
  const topMerchants = [...merchants.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, amount]) => ({name, amount}));
  const nextWeekDues = obligations(ledger, asOf, dayShift(asOf, 7), asOf).filter(o => o.impact === "out" && !o.projected);
  const room = safeToSpendSummary(ledger, month, asOf);
  const paceWeekly = Math.max(0, room.dailyRoom * 7);
  return {
    weekStart,
    weekEnd: asOf,
    weekSpent,
    weekIncome,
    paceWeekly,
    topMerchants,
    nextWeekTotal: sum(nextWeekDues.map(d => d.amount)),
    nextWeekCount: nextWeekDues.length,
  };
}

export type AnomalyAlert = {
  id: string;
  kind: "duplicate" | "spike" | "price_rise" | "mandate" | "stale_balance";
  title: string;
  detail: string;
  view: View;
  target?: string;
};

export function anomalyFeed(ledger: Ledger, month: string, asOf: string): AnomalyAlert[] {
  const alerts: AnomalyAlert[] = [];
  const reversed = reversedIds(ledger, asOf);
  const start = dayShift(asOf, -30);
  const recent = postedRows(ledger, start, asOf, asOf).filter(t => !t.reversal && t.type === "expense" && t.date >= start && t.date <= asOf && !reversed.has(t.id));
  const seenKey = new Set<string>();
  for (const entry of recent) {
    const k = duplicateEntryKey(entry);
    if (seenKey.has(k) && entry.confirmDuplicate !== true) {
      alerts.push({
        id: `dup:${entry.id}`,
        kind: "duplicate",
        title: `Possible duplicate · ${canonicalMerchantName(entry.note || "", ledger) || entry.category}`,
        detail: `${money(entry.signed)} recorded twice on ${entry.date}`,
        view: "Transactions",
      });
    } else {
      seenKey.add(k);
    }
  }
  const actual = categoryTotals(ledger, month, asOf).expense;
  const previous = [1, 2, 3].map(i => categoryTotals(ledger, monthShift(month, -i), asOf).expense);
  for (const category of ledger.categories.expense) {
    const currentActual = actual.get(category) ?? 0;
    if (currentActual <= 0) continue;
    const prev = previous.map(totals => totals.get(category) ?? 0).filter(v => v > 0);
    if (prev.length >= 2) {
      const avg = sum(prev) / prev.length;
      if (currentActual > avg * 1.4 && currentActual - avg >= 50_000) {
        alerts.push({
          id: `spike:${month}:${category}`,
          kind: "spike",
          title: `${category} spending spike`,
          detail: `${money(currentActual)} this cycle vs ${money(Math.round(avg))} avg`,
          view: "Monthly budget",
        });
      }
    }
  }
  for (const sub of subscriptionInsights(ledger, asOf)) {
    if (sub.priceDelta > 0) {
      alerts.push({
        id: `rise:${sub.id}`,
        kind: "price_rise",
        title: `Price increase · ${sub.name}`,
        detail: `${money(sub.previousAmount!)} → ${money(sub.amount)} (+${money(sub.priceDelta)})`,
        view: "Bills & policies",
      });
    }
    if (sub.mandateStatus === "expired" || sub.mandateStatus === "mismatch") {
      alerts.push({
        id: `mandate:${sub.id}`,
        kind: "mandate",
        title: sub.mandateStatus === "expired" ? `Mandate expired · ${sub.name}` : `Unlinked mandate debit · ${sub.name}`,
        detail: sub.mandateStatus === "expired" ? "Pay manually or renew UPI AutoPay" : "Debited recently without linking to recurring bill",
        view: "Bills & policies",
      });
    }
  }
  for (const acc of ledger.accounts) {
    const age = reconciliationAge(ledger, acc, asOf);
    if (age.tone === "stale") {
      alerts.push({
        id: `stale:${acc.id}`,
        kind: "stale_balance",
        title: `Confirm ${acc.name}`,
        detail: `${age.label} (${age.lastDate})`,
        view: "Accounts",
        target: acc.id,
      });
    }
  }
  return alerts;
}

export type DoctorIssue = {
  id: string;
  severity: "warning" | "info";
  title: string;
  detail: string;
  view: View;
  target?: string;
};

export function ledgerDoctorReport(ledger: Ledger, asOf: string): DoctorIssue[] {
  const issues: DoctorIssue[] = [];
  for (const acc of ledger.accounts) {
    if (acc.type !== "credit" && balance(ledger, acc, asOf) < 0) {
      issues.push({
        id: `neg:${acc.id}`,
        severity: "warning",
        title: `Negative balance in ${acc.name}`,
        detail: `${money(balance(ledger, acc, asOf))} as of ${asOf}. Check missing income or transfers.`,
        view: "Accounts",
        target: acc.id,
      });
    }
    const age = reconciliationAge(ledger, acc, asOf);
    if (age.days > 30) {
      issues.push({
        id: `recon:${acc.id}`,
        severity: "info",
        title: `Stale reconciliation · ${acc.name}`,
        detail: `${age.label}. Confirm current balance to anchor accuracy.`,
        view: "Accounts",
        target: acc.id,
      });
    }
  }
  const uncategorized = ledger.transactions.filter(t => (t.type === "expense" || t.type === "income" || t.type === "refund") && !t.category?.trim());
  if (uncategorized.length) {
    issues.push({
      id: "uncat",
      severity: "warning",
      title: `${uncategorized.length} uncategorized transaction(s)`,
      detail: "Assign categories so budgets and insights remain accurate.",
      view: "Transactions",
    });
  }
  const txIds = new Set(ledger.transactions.map(t => t.id));
  const orphanReceipts = rows(ledger.receipts).filter(r => r.txId && !txIds.has(field(r, "txId")));
  if (orphanReceipts.length) {
    issues.push({
      id: "orphan-receipts",
      severity: "info",
      title: `${orphanReceipts.length} unlinked receipt attachment(s)`,
      detail: "Review receipts whose original transaction was deleted or replaced.",
      view: "Receipts",
    });
  }
  const holdings = portfolio(ledger, asOf).positions.filter(p => p.quantity > 0);
  const staleQuotes = holdings.filter(p => !p.quote || dayShift(field(p.quote, "date"), 30) < asOf);
  if (staleQuotes.length) {
    issues.push({
      id: "stale-quotes",
      severity: "info",
      title: `${staleQuotes.length} investment holding(s) need valuation refresh`,
      detail: staleQuotes.map(p => field(p.asset, "name")).slice(0, 3).join(", "),
      view: "Investments",
    });
  }
  const missingGoalTarget = rows(ledger.goals).filter(g => g.active !== false && minor(g.target || 0) <= 0);
  if (missingGoalTarget.length) {
    issues.push({
      id: "zero-goal",
      severity: "info",
      title: `${missingGoalTarget.length} goal(s) missing target amount`,
      detail: "Add a target ₹ amount to calculate monthly funding.",
      view: "Goals",
    });
  }
  return issues;
}

export type ScenarioInput = {
  id: string;
  name: string;
  salaryRaisePct: number;
  oneTimeBonusMinor: number;
  monthlyExpenseDeltaMinor: number;
  newLoanEmiMinor: number;
};

export function evaluateScenario(ledger: Ledger, month: string, asOf: string, scenario: ScenarioInput) {
  const {worth, position} = netWorthMetrics(ledger, asOf);
  const salaryAmt = minor(Number(row(ledger.settings.salary).amount) || 0);
  const raiseMonthly = Math.round(salaryAmt * (scenario.salaryRaisePct / 100));
  const monthlyCashDelta = raiseMonthly - scenario.monthlyExpenseDeltaMinor - scenario.newLoanEmiMinor;
  const baseline12 = Array.from({length: 12}, (_, i) => cashMetrics(ledger, monthShift(month, i), asOf));
  const baseSurplusAnnual = sum(baseline12.map(m => m.inflow - m.outflow + m.expectedIncome - m.expectedOutflow));
  const base12NetWorth = worth + baseSurplusAnnual;
  const base24NetWorth = base12NetWorth + baseSurplusAnnual;
  const scenario12NetWorth = base12NetWorth + scenario.oneTimeBonusMinor + monthlyCashDelta * 12;
  const scenario24NetWorth = base24NetWorth + scenario.oneTimeBonusMinor + monthlyCashDelta * 24;
  return {
    base12NetWorth,
    base24NetWorth,
    scenario12NetWorth,
    scenario24NetWorth,
    monthlyDelta: monthlyCashDelta,
    currentCash: position.cash,
  };
}

export function variableIncomeSummary(ledger: Ledger, month: string, asOf: string) {
  const incomes = Array.from({length: 6}, (_, i) => {
    const m = monthShift(month, -i - 1);
    const p = reportPeriod(ledger, m);
    return totals(ledger, p.start, p.end, asOf).income;
  }).filter(v => v > 0).sort((a, b) => a - b);
  const medianIncome = incomes.length === 0 ? 0
    : incomes.length % 2 === 1 ? incomes[(incomes.length - 1) / 2]
      : Math.round((incomes[incomes.length / 2 - 1] + incomes[incomes.length / 2]) / 2);
  const expenses = Array.from({length: 6}, (_, i) => {
    const m = monthShift(month, -i - 1);
    const p = reportPeriod(ledger, m);
    return totals(ledger, p.start, p.end, asOf).spending;
  }).filter(v => v > 0);
  const avgExpense = expenses.length ? Math.round(sum(expenses) / expenses.length) : 0;
  const currentPeriod = reportPeriod(ledger, month);
  const currentInflow = totals(ledger, currentPeriod.start, currentPeriod.end, asOf).income;
  const smoothingSuggested = Math.max(0, currentInflow - medianIncome);
  const bufferMonths = avgExpense > 0 ? Number((netPosition(ledger, asOf).cash / avgExpense).toFixed(1)) : 0;
  return {medianIncome, avgExpense, currentInflow, smoothingSuggested, bufferMonths};
}

export function debtOptimizerCompare(ledger: Ledger, asOf: string, refinanceApr: number, refinanceFeeMinor: number, extraMinor: number) {
  const debts = debtRows(ledger, asOf);
  const minimumOnly = simulateDebt(debts, 0, "avalanche");
  const withExtra = simulateDebt(debts, extraMinor, "avalanche");
  const refinancedDebts = debts.map(d => d.known ? {...d, apr: Math.min(Number(d.apr ?? refinanceApr), refinanceApr)} : d);
  const refinanced = simulateDebt(refinancedDebts, extraMinor, "avalanche");
  const refinanceNetSavings = Math.max(0, withExtra.interest - refinanced.interest - refinanceFeeMinor);
  const cards = ledger.accounts.filter(a => a.type === "credit").map(card => {
    const usage = cardUsage(ledger, card, asOf);
    const limit = usage.limit;
    const forecast = Array.from({length: 12}, (_, i) => {
      const m = monthShift(asOf.slice(0, 7), i);
      const projectedUsed = Math.max(0, usage.used - Math.round(extraMinor * (i * 0.4)));
      return {month: m, utilization: limit > 0 ? Number((projectedUsed / limit * 100).toFixed(1)) : 0};
    });
    return {id: card.id, name: card.name, currentUtil: usage.utilization ?? 0, forecast};
  });
  return {
    minimumOnly,
    withExtra,
    refinanced,
    interestSavedWithExtra: Math.max(0, minimumOnly.interest - withExtra.interest),
    refinanceNetSavings,
    cards,
  };
}

export function xirr(cashflows: {amount: number; date: string}[]): number | null {
  if (cashflows.length < 2) return null;
  const hasNeg = cashflows.some(c => c.amount < 0), hasPos = cashflows.some(c => c.amount > 0);
  if (!hasNeg || !hasPos) return null;
  const sorted = [...cashflows].sort((a, b) => a.date.localeCompare(b.date));
  const t0 = Date.parse(sorted[0].date + "T12:00:00Z");
  const points = sorted.map(c => ({amount: c.amount, years: (Date.parse(c.date + "T12:00:00Z") - t0) / (365 * 86400000)}));
  let rate = 0.12;
  for (let i = 0; i < 40; i++) {
    let f = 0, df = 0;
    for (const p of points) {
      const base = 1 + rate;
      if (base <= 0.001) return null;
      const factor = Math.pow(base, p.years);
      f += p.amount / factor;
      df -= p.years * p.amount / (factor * base);
    }
    if (Math.abs(f) < 1e-4) return Number((rate * 100).toFixed(2));
    if (Math.abs(df) < 1e-9) break;
    rate = Math.max(-0.95, Math.min(10, rate - f / df));
  }
  return Number((rate * 100).toFixed(2));
}

export function portfolioAnalytics(ledger: Ledger, asOf: string) {
  const summary = portfolio(ledger, asOf);
  const events = workspaceRows(ledger, "investmentEvents").filter(e => field(e, "date") <= asOf);
  const allFlows: {amount: number; date: string}[] = [];
  const positionDetails = summary.positions.map(pos => {
    const assetId = field(pos.asset, "id");
    const flows: {amount: number; date: string}[] = [];
    let dividends = 0;
    let stcg = 0;
    let ltcg = 0;
    const buys: {date: string; units: number; unitCost: number}[] = [];
    for (const ev of events.filter(e => e.assetId === assetId).sort((a, b) => field(a, "date").localeCompare(field(b, "date")))) {
      const d = field(ev, "date"), amt = Number(ev.amount) || 0, units = Number(ev.units) || 0;
      if (ev.type === "Buy") {
        flows.push({date: d, amount: -amt});
        allFlows.push({date: d, amount: -amt});
        if (units > 0) buys.push({date: d, units, unitCost: amt / units});
      } else if (ev.type === "Dividend") {
        dividends += amt;
        flows.push({date: d, amount: amt});
        allFlows.push({date: d, amount: amt});
      } else if (ev.type === "Sell") {
        flows.push({date: d, amount: amt});
        allFlows.push({date: d, amount: amt});
        let rem = units, costBasis = 0;
        let oldestBuy = buys[0]?.date ?? d;
        while (rem > 0 && buys.length) {
          const lot = buys[0];
          const take = Math.min(rem, lot.units);
          costBasis += take * lot.unitCost;
          lot.units -= take;
          rem -= take;
          if (lot.units <= 0) buys.shift();
        }
        const gain = Math.round(amt - costBasis);
        const daysHeld = (Date.parse(d) - Date.parse(oldestBuy)) / 86400000;
        if (daysHeld > 365) ltcg += gain;
        else stcg += gain;
      }
    }
    if (pos.worth && pos.worth > 0) {
      flows.push({date: asOf, amount: pos.worth});
    }
    const lastQuoteDate = pos.quote ? field(pos.quote, "date") : "";
    const staleDays = lastQuoteDate ? Math.round((Date.parse(asOf) - Date.parse(lastQuoteDate)) / 86400000) : 999;
    return {
      id: assetId,
      name: field(pos.asset, "name"),
      kind: field(pos.asset, "kind"),
      worth: pos.worth ?? pos.cost,
      xirrPct: xirr(flows),
      dividends,
      stcg,
      ltcg,
      staleDays,
    };
  });
  if (summary.marketValue > 0) {
    allFlows.push({date: asOf, amount: summary.marketValue});
  }
  const totalValue = Math.max(1, sum(positionDetails.map(p => Math.max(0, p.worth))));
  const kindTotals = new Map<string, number>();
  for (const p of positionDetails) {
    kindTotals.set(p.kind || "Other", (kindTotals.get(p.kind || "Other") ?? 0) + Math.max(0, p.worth));
  }
  const targets = row(settingsV6(ledger).targetAllocations);
  const allocationDrift = [...kindTotals.entries()].map(([kind, value]) => {
    const actualPct = Number(((value / totalValue) * 100).toFixed(1));
    const targetPct = Number(targets[kind]) || actualPct;
    return {kind, value, actualPct, targetPct, driftPct: Number((actualPct - targetPct).toFixed(1))};
  });
  return {
    portfolioXirrPct: xirr(allFlows),
    positions: positionDetails,
    allocationDrift,
    totalStcg: sum(positionDetails.map(p => p.stcg)),
    totalLtcg: sum(positionDetails.map(p => p.ltcg)),
  };
}

export function sinkingFundMonthly(goal: Row, asOf: string): number {
  const left = Math.max(0, minor(goal.target || 0) - minor(goal.saved || 0));
  if (field(goal, "goalKind") === "sinking") {
    return Math.ceil(minor(goal.target || 0) / 12);
  }
  const deadline = field(goal, "deadline");
  if (!deadline || !/^\d{4}-\d{2}$/.test(deadline)) return left;
  const months = Math.max(1, (Number(deadline.slice(0, 4)) - Number(asOf.slice(0, 4))) * 12 + Number(deadline.slice(5)) - Number(asOf.slice(5, 7)) + 1);
  return Math.ceil(left / months);
}

export function merchantClusters(ledger: Ledger, asOf: string) {
  const counts = new Map<string, {raw: string; canonical: string; count: number; total: number}>();
  for (const t of ledger.transactions) {
    if (t.type !== "expense" || t.date > asOf || hasReversal(ledger, t.id, asOf)) continue;
    const raw = (t.note ?? "").split(/[·|#]/)[0].trim();
    if (!raw) continue;
    const canonical = canonicalMerchantName(raw, ledger) || raw;
    const key = raw.toLowerCase();
    const cur = counts.get(key) ?? {raw, canonical, count: 0, total: 0};
    cur.count++;
    cur.total += minor(t.amount);
    counts.set(key, cur);
  }
  return [...counts.values()].sort((a, b) => b.total - a.total);
}

export function mergeMerchantAlias(ledger: Ledger, canonical: string, aliases: string[]): Ledger {
  const target = canonical.trim();
  if (!target) throw Error("Enter a canonical merchant name.");
  const lowerSet = new Set(aliases.map(a => a.trim().toLowerCase()).filter(Boolean));
  const nextAliases = {...row(settingsV6(ledger).merchantAliases)};
  for (const alias of aliases) {
    if (alias.trim()) nextAliases[alias.trim().toLowerCase()] = target;
  }
  const nextTx = ledger.transactions.map(t => {
    const first = (t.note ?? "").split(/[·|#]/)[0].trim().toLowerCase();
    if (!lowerSet.has(first)) return t;
    const suffix = (t.note ?? "").includes("·") ? " · " + t.note!.split("·").slice(1).join("·").trim() : "";
    return {...t, note: (target + suffix).slice(0, 1200)};
  });
  return {
    ...ledger,
    transactions: nextTx,
    settings: {...ledger.settings, dailyV6: {...settingsV6(ledger), merchantAliases: nextAliases}},
  };
}

export function deriveBudgetPlan(ledger: Ledger, targetMonth: string, mode: "last" | "avg3" | "50-30-20", asOf: string) {
  const expenseCategories = ledger.categories.expense;
  if (mode === "last") {
    const prev = row(ledger.budgets[monthShift(targetMonth, -1)]);
    return structuredClone(prev);
  }
  if (mode === "avg3") {
    const previous = [1, 2, 3].map(i => categoryTotals(ledger, monthShift(targetMonth, -i), asOf).expense);
    const expense = Object.fromEntries(expenseCategories.map(cat => {
      const vals = previous.map(totals => totals.get(cat) ?? 0);
      return [cat, Math.round(sum(vals) / 3) / 100];
    }));
    const income = structuredClone(row(row(ledger.budgets[monthShift(targetMonth, -1)]).income));
    return {expense, income};
  }
  const baseIncome = minor(Number(row(ledger.settings.salary).amount) || 0) || variableIncomeSummary(ledger, targetMonth, asOf).medianIncome;
  const needsTotal = Math.round(baseIncome * 0.5);
  const wantsTotal = Math.round(baseIncome * 0.3);
  const needsCats = expenseCategories.filter(c => /food|grocer|util|hous|rent|med|insur|trans/i.test(c));
  const wantsCats = expenseCategories.filter(c => !needsCats.includes(c));
  const expense: Record<string, number> = {};
  for (const c of needsCats) expense[c] = Math.round(needsTotal / Math.max(1, needsCats.length)) / 100;
  for (const c of wantsCats) expense[c] = Math.round(wantsTotal / Math.max(1, wantsCats.length)) / 100;
  return {expense, income: {Paycheck: baseIncome / 100}};
}
