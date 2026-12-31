import {amountFromInput, dayShift, validDate, type Account, type EntryKind, type Ledger} from "./ledger.ts";

export type TransactionDraft = {
  kind: "transaction";
  type: EntryKind | "";
  amount?: number;
  accountId: string;
  destinationId: string;
  category: string;
  date: string;
  note: string;
};

export type WorkspaceActionKind = "calendarSync" | "tasksSync" | "sheetsExport" | "docsExport" | "driveBackup" | "gmailScan";
export type AssistantDraft = TransactionDraft | {kind: "reminder"; title: string; date: string} | {kind: "workspace"; action: WorkspaceActionKind; summary: string};
export type AssistantAction = AssistantDraft | {kind: "help"; message: string};

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const dateWords = /\b(?:(?:on|by)\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}(?:\/\d{1,2}\/|-\d{1,2}-)\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept?|october|oct|november|nov|december|dec)(?:\s+\d{4})?|today|tomorrow|yesterday|in\s+\d{1,3}\s+(?:days?|weeks?)|next\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b/i;
const trimText = (text: string) => text.trim().replace(/^[\s,:;]+|[\s,;.!?]+$/g, "");
function without(text: string, match: RegExpMatchArray) {
  const start = match.index ?? 0;
  return trimText(text.slice(0, start) + " " + text.slice(start + match[0].length));
}

function draftDate(text: string, asOf: string, reminder: boolean) {
  const match = text.match(dateWords);
  if (!match) {
    const unspecified = /\b(?:next|last)\s+(?:week|month|year)|\b(?:on|by)\s+\d/i.test(text);
    return {text, date: reminder || unspecified ? "" : asOf};
  }
  const phrase = match[1].toLowerCase();
  const iso = (year: string, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  let date = phrase;
  if (/^(?:today|tomorrow|yesterday)$/.test(phrase)) {
    date = dayShift(asOf, phrase === "tomorrow" ? 1 : phrase === "yesterday" ? -1 : 0);
  } else if (phrase.startsWith("in ")) {
    date = dayShift(asOf, Number(phrase.match(/\d+/)![0]) * (phrase.includes("week") ? 7 : 1));
  } else if (weekdays.includes(phrase.replace(/^next\s+/, ""))) {
    const weekday = weekdays.indexOf(phrase.replace(/^next\s+/, ""));
    const offset = weekday - new Date(asOf + "T12:00:00Z").getUTCDay();
    date = dayShift(asOf, phrase.startsWith("next ") ? (offset + 7) % 7 || 7 : reminder ? (offset + 7) % 7 : -((7 - offset) % 7));
  } else if (/^\d{1,2}[-/]/.test(phrase)) {
    const [day, month, year] = phrase.split(/[-/]/);
    date = iso(year, Number(month), Number(day));
  } else {
    const named = phrase.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)(?:\s+(\d{4}))?$/);
    if (named) {
      const month = months.indexOf(named[2].slice(0, 3)) + 1;
      date = iso(named[3] ?? asOf.slice(0, 4), month, Number(named[1]));
      if (reminder && !named[3] && date < asOf && validDate(date)) date = iso(String(Number(date.slice(0, 4)) + 1), month, Number(named[1]));
    }
  }
  return {text: without(text, match), date: validDate(date) && (!reminder || date >= asOf) ? date : ""};
}

const accountLabel = (text: string) => trimText(text).replace(/^the\s+/i, "").toLowerCase();

function onlyMatchingAccount(accounts: Account[], label: string) {
  const name = accountLabel(label);
  const exact = accounts.filter(account => accountLabel(account.name) === name);
  if (exact.length || name.length < 3) return exact.length === 1 ? exact[0] : undefined;
  const short = accounts.filter(account => accountLabel(account.name).startsWith(name + " "));
  return short.length === 1 ? short[0] : undefined;
}

function transactionFields(details: string, type: TransactionDraft["type"], ledger: Ledger) {
  const sources = new Set<string>(), destinations = new Set<string>(), categories = new Set<string>();
  const notes: string[] = [];
  const categoryList = type === "income" ? ledger.categories.income : ledger.categories.expense;
  for (const part of details.split(/\s+(?=(?:from|into|to|using|via|with|under|for|on|at)\s+)/i)) {
    const clause = part.match(/^(from|into|to|using|via|with|under|for|on|at)\s+(.+)$/i);
    const marker = clause?.[1].toLowerCase(), label = clause?.[2] ?? part;
    const account = marker && ["from", "into", "to", "using", "via", "with", "on"].includes(marker) ? onlyMatchingAccount(ledger.accounts, label) : undefined;
    const category = type && type !== "transfer" && type !== "cardPayment" && categoryList.find(item => accountLabel(item) === accountLabel(label));
    if (account) {
      const outgoing = type === "transfer" || type === "cardPayment";
      const target = marker === "to" || marker === "into";
      if (outgoing && target) {
        if ((account.type === "credit") === (type === "cardPayment")) destinations.add(account.id);
      } else if (account.type !== "credit" || (!outgoing && type !== "income")) sources.add(account.id);
    } else {
      if (category) categories.add(category);
      if (label && !(category && marker === "under")) notes.push(label);
    }
  }
  const sole = (items: Set<string>) => items.size === 1 ? [...items][0] : "";
  return {accountId: sole(sources), destinationId: sole(destinations), category: sole(categories), note: notes.join(" ").slice(0, 1200)};
}

const explicitAmounts = /(?:₹\s*|\b(?:inr|rs)\.?\s*)([+-]?\d[\d,]*(?:\.\d+)?)(?![\p{L}\d.,])/giu;
const leadingAmount = /^(?:of\s+)?([+-]?\d[\d,]*(?:\.\d+)?)(?=\s|$)/i;
const kinds: Record<string, EntryKind | ""> = {
  expense: "expense", spent: "expense", paid: "expense", purchase: "expense", income: "income", earned: "income", received: "income",
  refund: "refund", transfer: "transfer", transferred: "transfer", "card payment": "cardPayment", "card repayment": "cardPayment",
  "credit card payment": "cardPayment", "credit card repayment": "cardPayment", transaction: "", entry: ""
};

export function parseAssistantAction(question: string, ledger: Ledger, asOf: string): AssistantAction | null {
  const request = trimText(question.trim().replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, ""));
  const workspaceMatch: [RegExp, WorkspaceActionKind, string][] = [
    [/^(?:sync|export|push|add)\b.*\bgoogle calendar\b/i, "calendarSync", "Sync upcoming bills, EMIs, policies, and personal reminders into your dedicated Finance Atlas Google Calendar."],
    [/^(?:sync|export|push|add|create)\b.*\bgoogle tasks?\b/i, "tasksSync", "Sync upcoming dues, personal reminders, and Ledger Doctor follow-ups into Google Tasks."],
    [/^(?:export|create|generate|open)\b.*\bgoogle sheets?\b/i, "sheetsExport", "Export monthly summary, category budgets, transactions, loans & EMIs, credit cards, and holdings to Google Sheets."],
    [/^(?:export|create|generate|write|draft)\b.*\bgoogle docs?\b/i, "docsExport", "Create a formatted monthly financial health and tax summary document in Google Docs."],
    [/^(?:back\s*up|backup|upload|save)\b.*\bgoogle drive\b/i, "driveBackup", "Encrypt and upload your ledger backup snapshot to Google Drive."],
    [/^(?:scan|check|fetch|import)\b.*\bgmail\b/i, "gmailScan", "Scan recent Gmail bank alerts and statement attachments locally for review."],
  ];
  for (const [pattern, action, summary] of workspaceMatch) {
    if (pattern.test(request)) return {kind: "workspace", action, summary};
  }
  const reminder = request.match(/^(?:remind\s+me\b|(?:add|set|create|schedule)\s+(?:(?:an?|new|custom|recurring)\s+)*reminder\b)\s*(?:(?:to|for|about)\s+|:\s*)?(.*)$/i);
  if (reminder) {
    if (/\brecurring reminder\b|\bevery\s+(?:\d+\s+)?(?:day|week|month|quarter|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(?:daily|weekly|monthly|quarterly|yearly)(?=\s+(?:at|starting|on)\b|$)/i.test(request))
      return {kind: "help", message: "Assistant can draft a one-time reminder. Ask for a single date, such as ‘Remind me to pay rent tomorrow.’"};
    const due = draftDate(reminder[1], asOf, true);
    return {kind: "reminder", title: due.text.replace(/^(?:to|for|about)\s+/i, ""), date: due.date};
  }

  const command = request.match(/^(?:add|record|log|enter|create)\s+(?:(?:an?|new)\s+)*/i);
  const statement = /^(?:i\s+)(spent|paid|earned|received|transferred)\b/i.test(request) && !question.trim().endsWith("?");
  if (!command && !statement) return null;
  let details = request.slice(command?.[0].length ?? 0).replace(/^(?:(?:that\s+)?i\s+)/i, "");
  const namedType = details.match(/^(?:(?:credit\s+)?card\s+(?:repayment|payment)|expense|income|refund|transfer(?:red)?|purchase|spent|paid|earned|received|transaction|entry)\b/i);
  if (namedType) details = trimText(details.slice(namedType[0].length));
  const asType = details.match(/\s+as\s+(?:(?:an?|a)\s+)?(expense|income|refund|transfer|(?:credit\s+)?card\s+(?:repayment|payment))\b/i);
  const initialType = namedType ? kinds[namedType[0].toLowerCase().replace(/\s+/g, " ")] : undefined;
  const clarifiedType = asType ? kinds[asType[1].toLowerCase().replace(/\s+/g, " ")] : undefined;
  const type = initialType && clarifiedType && initialType !== clarifiedType ? "" : clarifiedType ?? initialType ?? "expense";
  if (asType) details = without(details, asType);
  const dated = draftDate(details, asOf, false);
  details = dated.text;
  const markedAmounts = [...details.matchAll(explicitAmounts)];
  const firstAmount = markedAmounts[0] ?? details.match(leadingAmount);
  if (/[$€£]\s*\d|\b(?:usd|eur|gbp)\s+\d|\d\s*(?:usd|eur|gbp|dollars?|euros?|pounds?)\b/i.test(details))
    return {kind: "help", message: "The ledger uses INR. Enter the rupee amount to draft this transaction."};
  if (!namedType && !asType && !firstAmount && !/₹|\b(?:inr|rs)\.?\s*\d/i.test(details)) return null;
  const afterAmount = firstAmount ? details.slice((firstAmount.index ?? 0) + firstAmount[0].length) : "";
  if (markedAmounts.length > 1 || /^\s*(?:and|plus|\+)\s*\d/i.test(afterAmount))
    return {kind: "help", message: "Draft one transaction at a time. Include one amount per message."};

  let amount: number | undefined;
  if (firstAmount) {
    try {
      const parsed = amountFromInput(firstAmount[1].replace(/,/g, ""));
      if (parsed > 0 && /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(firstAmount[1])) amount = parsed;
    } catch { /* Leave invalid amounts for the user to enter. */ }
    details = without(details, firstAmount).replace(/^of\s+/i, "");
  }
  return {kind: "transaction", type, amount, date: dated.date, ...transactionFields(details, type, ledger)};
}
