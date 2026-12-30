import {institutionFor} from "./brands.ts";
import {amountFromInput, dayShift, field, row, rows, validDate, type Account, type EntryKind, type Ledger} from "./ledger.ts";
import type {TransactionDraft} from "./assistant-actions.ts";

export type QuickAddParse = {
  draft: TransactionDraft;
  preview: string;
  confidence: "high" | "medium" | "low";
  warnings: string[];
};

const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const CATEGORY_HINTS: {pattern: RegExp; category: string}[] = [
  {pattern: /\b(swiggy|zomato|lunch|dinner|breakfast|cafe|coffee|restaurant|food|biryani|tea|pizza)\b/i, category: "Food"},
  {pattern: /\b(blinkit|zepto|instamart|bigbasket|dmart|grocery|groceries|milk|vegetables|fruits)\b/i, category: "Groceries"},
  {pattern: /\b(uber|ola|rapido|metro|fuel|petrol|diesel|fastag|auto|cab|flight|train|irctc)\b/i, category: "Transport"},
  {pattern: /\b(electricity|wifi|broadband|airtel|jio|vi|water|gas|recharge|bill|utilities)\b/i, category: "Utilities"},
  {pattern: /\b(netflix|spotify|youtube|prime|hotstar|apple|icloud|subscription|notion|chatgpt)\b/i, category: "Subscriptions"},
  {pattern: /\b(amazon|flipkart|myntra|shopping|clothes|shoes|electronics)\b/i, category: "Shopping"},
  {pattern: /\b(rent|house|society|maintenance)\b/i, category: "Housing"},
  {pattern: /\b(pharmacy|apollo|1mg|doctor|hospital|medical|medicine|clinic)\b/i, category: "Medical"},
  {pattern: /\b(insurance|lic|policy|premium)\b/i, category: "Insurance"},
];

export function canonicalMerchantName(note: string, ledger: Ledger): string {
  const clean = note.split(/[·|#]/)[0].trim();
  if (!clean) return "";
  const aliases = row(row(ledger.settings.dailyV6).merchantAliases);
  const lower = clean.toLowerCase();
  for (const [alias, target] of Object.entries(aliases)) {
    if (typeof target === "string" && target.trim() && lower === alias.trim().toLowerCase()) {
      return target.trim();
    }
  }
  return clean;
}

function matchCategoryFromRules(text: string, type: EntryKind, ledger: Ledger): string {
  const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
  const lower = text.toLowerCase();
  for (const [acctRules] of Object.entries(row(ledger.settings.statementAutomation))) {
    void acctRules;
  }
  for (const item of Object.values(row(ledger.settings.statementAutomation))) {
    for (const rule of rows(row(item).rules)) {
      const note = field(rule, "note").toLowerCase();
      const cat = field(rule, "category");
      if (note && lower.includes(note) && categories.includes(cat)) return cat;
    }
  }
  const direct = categories.find(cat => lower.includes(cat.toLowerCase()));
  if (direct) return direct;
  if (type === "income") {
    if (/\b(salary|paycheck|stipend|payroll)\b/i.test(text) && categories.includes("Paycheck")) return "Paycheck";
    if (/\b(dividend|interest)\b/i.test(text) && categories.includes("Interest")) return "Interest";
    if (/\b(cashback|reward|bonus|refund)\b/i.test(text) && categories.includes("Gifts & Cashback")) return "Gifts & Cashback";
    return categories[0] ?? "Other Income";
  }
  for (const hint of CATEGORY_HINTS) {
    if (hint.pattern.test(text) && categories.includes(hint.category)) return hint.category;
  }
  return "";
}

function parseShorthandAmount(token: string): number | undefined {
  const m = token.trim().match(/^(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|l|lac|lakh)?$/i);
  if (!m) return undefined;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base) || base <= 0) return undefined;
  const unit = (m[2] ?? "").toLowerCase();
  const scaled = unit === "k" ? base * 1000 : unit.startsWith("l") ? base * 100_000 : base;
  try {
    return amountFromInput(scaled.toFixed(2));
  } catch {
    return undefined;
  }
}

function detectAccount(tokens: string[], fullLower: string, ledger: Ledger, filter?: (a: Account) => boolean): Account | undefined {
  const candidates = ledger.accounts.filter(a => !filter || filter(a));
  if (!candidates.length) return undefined;
  const digits = /\b(\d{4})\b/.exec(fullLower)?.[1];
  if (digits) {
    const byEnding = candidates.find(a => field(a, "messageEnding") === digits);
    if (byEnding) return byEnding;
  }
  let best: {account: Account; score: number} | undefined;
  for (const acc of candidates) {
    const nameLower = acc.name.toLowerCase();
    const bank = institutionFor(acc);
    let score = 0;
    if (fullLower.includes(nameLower)) score += 100;
    for (const part of nameLower.split(/\s+/)) {
      if (part.length >= 3 && tokens.includes(part)) score += 25;
    }
    if (bank && fullLower.includes(bank.id)) score += 30;
    if (bank && fullLower.includes(bank.name.toLowerCase())) score += 35;
    if (acc.type === "cash" && tokens.includes("cash")) score += 20;
    if (score > (best?.score ?? 0)) best = {account: acc, score};
  }
  return best && best.score > 0 ? best.account : undefined;
}

function extractNaturalDate(text: string, asOf: string): {date: string; stripped: string} {
  let out = text;
  const rel = /\b(today|yesterday)\b/i.exec(out);
  if (rel) {
    const d = dayShift(asOf, rel[1].toLowerCase() === "yesterday" ? -1 : 0);
    out = out.replace(rel[0], " ");
    return {date: d, stripped: out};
  }
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(out);
  if (iso && validDate(iso[1]) && iso[1] <= asOf) {
    return {date: iso[1], stripped: out.replace(iso[0], " ")};
  }
  const dmy = /\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/.exec(out);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const d = `${yr}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    if (validDate(d) && d <= asOf) return {date: d, stripped: out.replace(dmy[0], " ")};
  }
  const dMon = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{4}))?\b/i.exec(out);
  if (dMon) {
    const m = monthNames.indexOf(dMon[2].toLowerCase()) + 1;
    const yr = dMon[3] ?? asOf.slice(0, 4);
    const d = `${yr}-${String(m).padStart(2, "0")}-${dMon[1].padStart(2, "0")}`;
    if (validDate(d) && d <= asOf) return {date: d, stripped: out.replace(dMon[0], " ")};
  }
  return {date: asOf, stripped: out};
}

export function parseQuickAdd(input: string, ledger: Ledger, asOf: string): QuickAddParse | null {
  const raw = input.trim();
  if (!raw || raw.length > 500) return null;
  if (/\b(?:otp|pin|password)\b/i.test(raw)) return null;

  const {date, stripped} = extractNaturalDate(raw, asOf);
  const amountMatches = [...stripped.matchAll(/(?:^|\s)(?:₹\s*|rs\.?\s*|inr\s*)?(\d[\d,]*(?:\.\d{1,2})?\s*(?:k|lakh|lac|l)?)(?=\s|$|[,.])/gi)];
  let amount: number | undefined;
  let amountMatchText = "";
  for (const m of amountMatches) {
    const parsed = parseShorthandAmount(m[1]);
    if (parsed !== undefined) {
      amount = parsed;
      amountMatchText = m[0];
      break;
    }
  }
  if (amount === undefined) return null;

  const lower = stripped.toLowerCase();
  const isTransfer = /\b(?:transfer(?:red)?|moved?|sent\s+to\s+self|to\s+cash|to\s+wallet)\b/i.test(stripped);
  const isCardRepay = /\b(?:card\s+(?:payment|repayment|bill)|paid\s+.*card\s+bill)\b/i.test(stripped);
  const isIncome = /\b(?:salary|paycheck|credited|income|earned|dividend|bonus|stipend|received\s+(?:from|salary))\b/i.test(stripped);
  const isRefund = /\b(?:refund|cashback|reimbursed|returned)\b/i.test(stripped);

  const type: EntryKind = isCardRepay ? "cardPayment" : isTransfer ? "transfer" : isRefund ? "refund" : isIncome ? "income" : "expense";
  const withoutAmt = amountMatchText ? stripped.replace(amountMatchText, " ") : stripped;
  const tokens = withoutAmt.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];

  let account: Account | undefined;
  let destination: Account | undefined;
  if (type === "transfer" && /\bto\b/i.test(withoutAmt)) {
    const [left, right] = withoutAmt.split(/\bto\b/i);
    account = detectAccount(left.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [], left.toLowerCase(), ledger, a => a.type !== "credit");
    destination = detectAccount((right ?? "").toLowerCase().match(/[a-z0-9]{2,}/g) ?? [], (right ?? "").toLowerCase(), ledger, a => a.type !== "credit" && a.id !== account?.id);
  } else if (type === "cardPayment") {
    account = detectAccount(tokens, lower, ledger, a => a.type !== "credit");
    destination = detectAccount(tokens, lower, ledger, a => a.type === "credit");
  } else {
    account = detectAccount(tokens, lower, ledger, type === "income" ? a => a.type !== "credit" : undefined);
  }
  if (!account && ledger.accounts.length === 1) account = ledger.accounts[0];

  const cleanNoteTokens = withoutAmt
    .replace(/\b(?:spent|paid|debited|credited|received|transferred|from|into|via|using|with|on|for|at|in|to|as|expense|income|salary)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const accountWords = new Set((account?.name.toLowerCase().split(/\s+/) ?? []).concat(destination?.name.toLowerCase().split(/\s+/) ?? []));
  const noteParts = cleanNoteTokens.split(" ").filter(word => word && !accountWords.has(word.toLowerCase()));
  const rawNote = noteParts.join(" ").trim() || (type === "income" && isIncome ? "Salary" : "");
  const note = canonicalMerchantName(rawNote, ledger) || rawNote;
  const category = type === "transfer" || type === "cardPayment" ? "" : matchCategoryFromRules(raw + " " + note, type, ledger);

  const warnings: string[] = [];
  if (!account) warnings.push("Pick the account");
  if (type !== "transfer" && type !== "cardPayment" && !category) warnings.push("Pick a category");
  if (type === "transfer" && !destination) warnings.push("Pick destination account");
  if (type === "cardPayment" && !destination) warnings.push("Pick credit card");

  const ending = account ? field(account, "messageEnding") : "";
  const accountLabel = account ? `${account.name}${ending ? ` ··${ending}` : ""}` : "Account ?";
  const preview = [
    note || (type === "income" ? "Income" : type === "transfer" ? "Transfer" : "Expense"),
    category || (type === "transfer" ? (destination?.name ? `→ ${destination.name}` : "Transfer") : type === "cardPayment" ? "Card payment" : "Category ?"),
    accountLabel,
  ].join(" · ");

  return {
    draft: {
      kind: "transaction",
      type,
      amount,
      accountId: account?.id ?? "",
      destinationId: destination?.id ?? "",
      category,
      date,
      note: note.slice(0, 120),
    },
    preview,
    confidence: warnings.length === 0 ? "high" : amount !== undefined && (account || category) ? "medium" : "low",
    warnings,
  };
}

export function parseReceiptText(text: string, fileName: string, ledger: Ledger, asOf: string): QuickAddParse {
  const clean = text.trim();
  const {date} = extractNaturalDate(clean, asOf);
  const lines = clean.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const totalLine = lines.findLast(line => /\b(?:grand\s*total|net\s*amount|amount\s*paid|total\s*due|total)\b/i.test(line));
  const totalNum = totalLine?.match(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i)?.[1];
  let amount = totalNum ? parseShorthandAmount(totalNum) : undefined;
  if (amount === undefined) {
    const allNums = [...clean.matchAll(/(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d{1,2})?)/gi)]
      .map(m => parseShorthandAmount(m[1]))
      .filter((v): v is number => v !== undefined);
    if (allNums.length) amount = Math.max(...allNums);
  }
  const merchantLine = lines.find(line =>
    line.length >= 3 && line.length <= 48 &&
    !/^(?:tax invoice|invoice|receipt|bill|gstin|date|total|amount)/i.test(line) &&
    !/^\d[\d\s/:-]+$/.test(line)
  ) ?? fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim();
  const note = canonicalMerchantName(merchantLine, ledger) || merchantLine.slice(0, 80);
  const category = matchCategoryFromRules(`${clean} ${note}`, "expense", ledger);
  const account = detectAccount((clean.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []), clean.toLowerCase(), ledger);
  const warnings: string[] = [];
  if (amount === undefined) warnings.push("Confirm receipt total");
  if (!account) warnings.push("Select payment account");
  if (!category) warnings.push("Select category");
  return {
    draft: {
      kind: "transaction",
      type: "expense",
      amount,
      accountId: account?.id ?? "",
      destinationId: "",
      category,
      date,
      note,
    },
    preview: `${note || "Receipt"} · ${category || "Expense"} · ${account?.name || "Choose account"}`,
    confidence: warnings.length === 0 ? "high" : "medium",
    warnings,
  };
}
