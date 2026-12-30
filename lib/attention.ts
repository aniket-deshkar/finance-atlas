import {budgetLimits, categoryTotals, debtRows, obligations, salaryFunding, settingsV6, type Obligation} from "./finance.ts";
import {dayShift, field, money, reportPeriod, rows, validDate, type Ledger} from "./ledger.ts";
import type {View} from "./navigation.ts";
import {vehicleReminders} from "./assets.ts";

export type AttentionItem = {
  id: string; fingerprint: string; title: string; detail: string; priority: number; view: View; target?: string;
  source?: "local" | "specialist" | "reminder" | "personal"; dueDate?: string;
};
export type AIProposal = {ref: string; reason: string};
export type AgentResult = {specialist: string; status: string; items: AIProposal[]};
type Evidence = Omit<AttentionItem, "fingerprint"> & {actual: number; budget: number} |
  Omit<AttentionItem, "fingerprint"> & {dueDate: string; amount: number; kind: string; status: string};

function paymentFact(entry: Obligation, asOf: string) {
  const kind = entry.statement || entry.transaction?.type === "cardPayment" ? "card" : entry.installment ? "emi" : entry.bill ? "bill" : "other";
  const status = entry.pending ? "pending" : entry.date < asOf ? "overdue" : "upcoming";
  const view: View = kind === "card" ? "Card statements" : kind === "emi" ? "EMIs & recoveries" : kind === "bill" ? "Bills & policies" : "Payment calendar";
  return {id: "due:" + entry.id, title: entry.name, detail: money(entry.amount) + " · " + entry.date + " · " + status,
    priority: status === "overdue" ? 0 : 1, view, target: entry.cardId, dueDate: entry.date, amount: entry.amount, kind, status};
}

export function analysisContext(s: Ledger, month: string, asOf: string) {
  const {start, end} = reportPeriod(s, month);
  const actual = categoryTotals(s, month, asOf).expense;
  const limits = budgetLimits(s, month, asOf);
  const spending = s.categories.expense.map(category => ({
    category, actual: actual.get(category) ?? 0, budget: limits.get(category) ?? 0
  })).filter(item => item.budget > 0)
    .sort((a, b) => (b.actual - b.budget) - (a.actual - a.budget)).slice(0, 12);
  const upcoming = obligations(s, dayShift(asOf, -30), dayShift(asOf, 14), asOf)
    .filter(entry => entry.impact === "out" && !entry.projected && entry.amount > 0);
  const due = upcoming.slice(0, 12).map(entry => paymentFact(entry, asOf));
  const evidence = new Map<string, Evidence>();
  const spendFacts = spending.map(({category, actual, budget}, index) => {
    const id = "spend-" + index;
    evidence.set(id, {id: "spend:" + month + ":" + category, title: "Review " + category + " spending",
      detail: money(actual) + " spent against a " + money(budget) + " budget.", priority: 2, view: "Monthly budget", actual, budget});
    return {id, actual, budget};
  });
  const dueFacts = due.map((entry, index) => {
    const id = "due-" + index;
    evidence.set(id, entry);
    return {id, dueDate: entry.dueDate, amount: entry.amount, kind: entry.kind, status: entry.status};
  });
  return {summary: {start, end, asOf, spending: spendFacts, obligations: dueFacts}, evidence, upcoming};
}

function fingerprint(item: Omit<AttentionItem, "fingerprint">): AttentionItem {
  return {...item, fingerprint: JSON.stringify([item.detail, item.priority])};
}

export function currentAttention(s: Ledger, month: string, asOf: string, context: ReturnType<typeof analysisContext>): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (settingsV6(s).reminders !== false) {
    for (const entry of context.upcoming.filter(entry => entry.date <= dayShift(asOf, 7))) {
      const {id, title, detail, priority, view, target, dueDate} = paymentFact(entry, asOf);
      items.push(fingerprint({id, title, detail, priority, view, target, dueDate, source: "reminder"}));
    }
    for (const reminder of vehicleReminders(s, dayShift(asOf,-7), dayShift(asOf,14))) {
      items.push(fingerprint({id:"vehicle:" + reminder.id, title:reminder.name, detail:reminder.date, dueDate:reminder.date,
        priority:reminder.date < asOf ? 0 : 2, view:"Vehicles", source:"reminder"}));
    }
  }
  for (const fact of context.evidence.values()) if ("budget" in fact && fact.actual >= fact.budget * .8) {
    const {id, title, detail, view} = fact;
    items.push(fingerprint({id, title, detail, priority: fact.actual > fact.budget ? 1 : 2, view, source: "local"}));
  }
  const missing = debtRows(s, asOf).filter(debt => !debt.known);
  if (missing.length) items.push(fingerprint({id: "missing-balances", title: "Confirm outstanding loan balances",
    detail: String(missing.length) + " loan principal balance(s) are missing.", priority: 1, view: "Debt & credit"}));
  if (s.accounts.length && s.settings.salary) {
    const funding = salaryFunding(s, month, asOf);
    if (funding.shortfall > 0) items.push(fingerprint({id: "salary-funding:" + month, title: "Review salary funding",
      detail: "Estimated shortfall " + money(funding.shortfall) + " through " + funding.end + ".", priority: 0, view: "Salary & transfers"}));
  }
  return items;
}

export function reviewProposals(results: AgentResult[], context: ReturnType<typeof analysisContext>): AttentionItem[] {
  const merged = new Map<string, AttentionItem>();
  for (const result of results) for (const proposal of result.items) {
    const fact = context.evidence.get(proposal.ref);
    if (!fact) continue;
    const {id, title, detail, priority, view, target, dueDate} = fact;
    merged.set(id, fingerprint({id, title, detail, priority, view, target, dueDate, source: "specialist"}));
  }
  return [...merged.values()];
}

export function updateReview(s: Ledger, item: AttentionItem, status: "dismissed" | "resolved" | "snoozed", until = ""): Ledger {
  const decisions = rows(s.settings.attentionDecisions).filter(entry => field(entry, "id") !== item.id);
  return {...s, settings: {...s.settings, attentionDecisions: [...decisions, {id: item.id, fingerprint: item.fingerprint, status, ...(status === "snoozed" ? {until} : {})}].slice(-500)}};
}

export function personalReminders(s: Ledger) {
  return rows(s.settings.personalReminders).flatMap(entry => {
    const id = field(entry, "id"), title = field(entry, "title"), date = field(entry, "date");
    return id && title && validDate(date) ? [{id, title, date}] : [];
  });
}

export function addReminder(s: Ledger, title: string, date: string, asOf: string): Ledger {
  const reminders = personalReminders(s);
  if (!title.trim() || title.length > 120 || !validDate(date) || date < asOf) throw Error("Enter a reminder and choose today or a future date.");
  if (reminders.length >= 100) throw Error("Complete an existing reminder before adding another.");
  return {...s, settings: {...s.settings, personalReminders: [...reminders, {id: crypto.randomUUID(), title: title.trim(), date}]}};
}

export function completeReminder(s: Ledger, id: string): Ledger {
  return {...s, settings: {...s.settings, personalReminders: personalReminders(s).filter(reminder => reminder.id !== id),
    attentionDecisions: rows(s.settings.attentionDecisions).filter(decision => field(decision, "id") !== id)}};
}

export function snoozedAttention(s: Ledger, asOf: string) {
  return new Set(rows(s.settings.attentionDecisions).filter(decision => decision.status === "snoozed" && field(decision, "until") > asOf).map(decision => field(decision, "id")));
}

export function attentionItems(s: Ledger, month: string, asOf: string, context: ReturnType<typeof analysisContext>) {
  const items = new Map<string, AttentionItem & {stale?: boolean}>();
  for (const item of currentAttention(s, month, asOf, context)) items.set(item.id, item);
  const facts = new Map([...context.evidence.values()].map(fact => [fact.id, fact]));
  for (const item of rows(s.settings.attentionSuggestions)) {
    const fact = facts.get(field(item, "id"));
    if (!fact || typeof item.fingerprint !== "string" || typeof item.detail !== "string") continue;
    const local = items.get(fact.id);
    const {id, title, detail, priority, view, target, dueDate} = fact;
    const stale = item.stale === true || detail !== item.detail;
    if (!local || !stale) items.set(id, {id, title, detail, priority: local?.priority ?? priority, view, target, dueDate,
      source: "specialist", fingerprint: local?.fingerprint ?? item.fingerprint, stale});
  }
  for (const reminder of personalReminders(s)) {
    items.set(reminder.id, fingerprint({id: reminder.id, title: reminder.title, detail: reminder.date, dueDate: reminder.date,
      priority: reminder.date <= asOf ? 0 : 3, view: "Overview", source: "personal"}));
  }
  const decisions = new Map(rows(s.settings.attentionDecisions).map(decision => [decision.id, decision]));
  const snoozed = snoozedAttention(s, asOf);
  return [...items.values()].filter(item => {
    const decision = decisions.get(item.id);
    return !snoozed.has(item.id) && (decision?.status === "snoozed" || decision?.fingerprint !== item.fingerprint);
  }).sort((a, b) => a.priority - b.priority || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.title.localeCompare(b.title));
}
