import { field, importLedger, minor, row, rows, validDate, type Entry, type Ledger, type Row } from "./ledger.ts";
import {extractTransactionReference} from "./alert-parser.ts";
import {desktopDownload, isDesktop} from "./desktop.ts";
import { matchRecordedBills, validateFinance } from "./finance.ts";
import {downloadOnAndroid, isAndroid} from "./android.ts";

export function csvEncode(table: unknown[][]) {
  return "\uFEFF" + table.map(line => line.map(value => {
    const text = String(value ?? "");
    const safe = /^[=+@\-\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(",")).join("\r\n");
}

export function csvParse(text: string, delimiter: "," | ";" | "\t" = ","): string[][] {
  if (text.length > 3_000_000) throw new Error("Choose a statement CSV smaller than 3 MB.");
  const result: string[][] = [];
  let cell = "", line: string[] = [], quoted = false, closed = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {cell += '"'; i++;}
      else if (c === '"') {quoted = false;closed = true;}
      else cell += c;
    } else if (c === '"') {
      if (cell || closed) throw new Error("Malformed CSV quotes.");
      quoted = true;
    } else if (c === delimiter) {line.push(cell);cell = "";closed = false;}
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      line.push(cell); if (line.some(c => c.trim())) result.push(line);
      cell = "";line = [];closed = false;
    } else {
      if (closed && c.trim()) throw new Error("Unexpected text after a quoted CSV cell.");
      if (!closed) cell += c;
    }
  }
  if (quoted) throw new Error("An unclosed CSV quote was found.");
  line.push(cell);if (line.some(c => c.trim())) result.push(line);
  return result;
}

export function decodeStatementFile(bytes: ArrayBuffer) {
  const [a, b] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", {fatal:true}).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function bankDate(text: string, dateOrder: "day-first" | "month-first") {
  text = text.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[ T])/.exec(text);
  if (iso && validDate(iso[1])) return iso[1];
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:$|\s)/.exec(text);
  if (match) {
    const year = match[3].length === 2 ? String(2000 + Number(match[3])) : match[3];
    const date = year + "-" + (dateOrder === "day-first" ? match[2] : match[1]).padStart(2, "0") + "-" + (dateOrder === "day-first" ? match[1] : match[2]).padStart(2, "0");
    if (validDate(date)) return date;
  }
  const named = /^(\d{1,2})[\s\/-]+([A-Za-z]{3,9})[\s,\/-]+(\d{4}|\d{2})(?:$|\s)/.exec(text);
  if (named) {
    const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(named[2].slice(0, 3).toLowerCase()) + 1;
    const year = named[3].length === 2 ? String(2000 + Number(named[3])) : named[3];
    const date = year + "-" + String(month).padStart(2, "0") + "-" + named[1].padStart(2, "0");
    if (month && validDate(date)) return date;
  }
  throw new Error("Use YYYY-MM-DD, DD/MM/YYYY, DD/MM/YY or DD Mon YYYY dates.");
}
function numeric(text: string) {
  text = text.trim();
  if (!text || text === "-" || text === "—") return 0;
  const negative = /dr\.?$/i.test(text) || /^\(/.test(text);
  const cleaned = text.replace(/(?:cr|dr)\.?$/i, "").replace(/^(?:inr|rs\.?)\s*/i, "").replace(/[₹,\s()]/g, "");
  if (!/^[+-]?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(cleaned)) throw new Error("Review the statement's monetary amounts.");
  return negative ? -Math.abs(Number(cleaned)) : Number(cleaned);
}
const signature = (entry: Row) => [entry.date, entry.type, minor(entry.amount), entry.accountId, entry.toId ?? "", field(entry, "note").trim().toLowerCase()].join("|");
export type Staged = {entry: Entry; match: string; possible: string; selected: boolean; statementAccountId: string; signed: number};
const normalizeDescription = (value?: string) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export function statementMovement(entry: Entry, accountId: string) {
  if (entry.accountId === accountId) return minor(entry.amount) * (entry.type === "income" || entry.type === "refund" ? 1 : -1);
  return entry.toId === accountId && (entry.type === "transfer" || entry.type === "cardPayment") ? minor(entry.amount) : 0;
}
export function statementMatchIndex(ledger: Ledger, accountId: string) {
  const index = new Map<number, Entry[]>();
  for (const entry of ledger.transactions) {
    const movement = statementMovement(entry, accountId);
    if (!movement) continue;
    const matching = index.get(movement);
    if (matching) matching.push(entry);
    else index.set(movement, [entry]);
  }
  return index;
}

export function statementMatches(ledger: Ledger, item: Staged, index?: Map<number, Entry[]>) {
  const candidates = index ? index.get(item.signed) ?? [] : ledger.transactions;
  return candidates.filter(t => withinPostingDay(t.date, item.entry.date) && statementMovement(t, item.statementAccountId) === item.signed)
    .sort((a,b) => Number(b.date === item.entry.date) - Number(a.date === item.entry.date) || a.date.localeCompare(b.date));
}
const withinPostingDay = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 86_400_000;

export const statementFields = {
  date: ["transactiondate", "txndate", "date", "postingdate", "valuedate", "bookingdate"],
  note: ["description", "narration", "particulars", "particular", "details", "note", "merchant", "remarks", "transactiondetails", "transactionremarks"],
  debit: ["debit", "withdrawal", "withdrawalamt", "withdrawalamtinr", "debitamount", "debitinr", "moneyout", "paidout"],
  credit: ["credit", "deposit", "depositamt", "depositamtinr", "creditamount", "creditinr", "moneyin", "paidin"],
  amount: ["transactionamount", "txnamount", "amount", "amountinr"],
  direction: ["transactiontype", "type", "direction", "drcr", "crdr", "drcrind", "indicator"]
} as const;
export type StatementColumns = Record<keyof typeof statementFields, number>;

const institutionKeywords: {id: string; pattern: RegExp}[] = [
  {id: "hdfc", pattern: /\bhdfc\b/i},
  {id: "sbin", pattern: /\b(?:sbi|state bank)\b/i},
  {id: "icic", pattern: /\bicici\b/i},
  {id: "utib", pattern: /\baxis\b/i},
  {id: "kkbk", pattern: /\bkotak\b/i},
  {id: "indb", pattern: /\bindusind\b/i},
  {id: "scbl", pattern: /\bstandard chartered\b/i}
];

export function detectStatementAccount(filename: string, sampleText: string, ledger: Ledger) {
  if (!ledger.accounts.length) return null;
  const decodedSample = sampleText.slice(0, 6000)
    .replace(/[\ue071-\ue07a]/g, char => String(char.charCodeAt(0) - 0xe071))
    .replaceAll("\ue093", ",").replaceAll("\ue094", ".").replaceAll("\uee47", ":").replaceAll("\uee6a", "+").replaceAll("\0", " ");
  const corpus = (filename + "\n" + decodedSample).toLowerCase();
  const creditClues = /\b(?:credit\s*card|card\s*statement|cashpoints|minimum\s*(?:amount\s*)?due|available\s*credit|credit\s*limit|card\s*ending|billing\s*cycle|total\s*(?:amount\s*)?dues?|purchases\s*\/\s*debits|available\s*cash\s*limit)\b/i.test(corpus);
  const strongBankClues = /\b(?:withdrawal\s*\(dr\.?\)|deposit\s*\(cr\.?\)|savings\s*account|current\s*account|ifsc|cheque)\b/i.test(corpus);
  const weakBankClues = /\b(?:opening\s*balance|closing\s*balance)\b/i.test(corpus);
  const detectedKind: "credit" | "bank" | undefined =
    creditClues && !strongBankClues ? "credit" :
    (strongBankClues || weakBankClues) && !creditClues ? "bank" : undefined;

  let best: {accountId: string; reason: string; score: number} | null = null;
  let tied = false;
  for (const account of ledger.accounts) {
    let score = 0;
    const reasons: string[] = [];
    const ending = field(account, "messageEnding").replace(/[^0-9]/g, "");
    if (ending && new RegExp(`(?:^|[^0-9])${ending}(?:[^0-9]|$)`).test(corpus)) {
      score += 10;
      if (new RegExp(`card\\s*(?:no\\.?|number)?\\s*[:#-]?\\s*[x*•]{2,}\\s*${ending}(?:[^0-9]|$)`).test(corpus)) score += 4;
      reasons.push("matched ····" + ending);
    }
    const nameTokens = account.name.toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length >= 3);
    if (nameTokens.length && nameTokens.every(token => corpus.includes(token))) {
      score += 6;
      reasons.push("matched account name");
    }
    const inst = field(account, "institution") || institutionKeywords.find(item => item.pattern.test(account.name))?.id;
    const instMatch = inst ? institutionKeywords.find(item => item.id === inst && item.pattern.test(corpus)) : undefined;
    if (instMatch) {
      score += 4;
      reasons.push("matched " + instMatch.id.toUpperCase());
    }
    const net = field(account, "network");
    if (net && net !== "generic" && new RegExp(`\\b${net}\\b`, "i").test(corpus)) {
      score += 3;
      reasons.push("matched " + net);
    }
    if (detectedKind && account.type === detectedKind) score += 2;
    else if (detectedKind && account.type !== detectedKind && account.type !== "cash") score -= 2;
    if (score > (best?.score ?? 2)) {
      best = {accountId: account.id, reason: reasons.join(" · ") || (detectedKind === "credit" ? "credit card statement" : "bank statement"), score};
      tied = false;
    } else if (score === best?.score && score >= 3) {
      tied = true;
    }
  }
  if (best && !tied) return {accountId: best.accountId, reason: best.reason, detectedKind};
  if (detectedKind) {
    const candidates = ledger.accounts.filter(a => a.type === detectedKind);
    if (candidates.length === 1) return {accountId: candidates[0].id, reason: detectedKind === "credit" ? "sole credit card" : "sole bank account", detectedKind};
  }
  return detectedKind ? {accountId: "", reason: "", detectedKind} : null;
}

const categoryRules: {type: "expense" | "income"; category: string[]; pattern: RegExp}[] = [
  {type: "expense", category: ["Food", "Dining", "Groceries"], pattern: /\b(?:swiggy|zomato|ubereats|dominos|pizza|mcdonald|kfc|starbucks|cafe|coffee|bakery|foods?|restaurant|dining|blinkit|zepto|instamart|bigbasket|dmart|grocery|supermarket)\b/i},
  {type: "expense", category: ["Transportation", "Transport", "Commute"], pattern: /\b(?:uber|ola|rapido|metro|fastag|fuel|petrol|diesel|iocl|bpcl|hpcl|indian\s*oil|shell|parking|toll|autocare|auto\s*care|auto\s*mobiles?|atomobiles?|service\s*sta(?:tion)?)\b/i},
  {type: "expense", category: ["Travel", "Holidays"], pattern: /\b(?:irctc|indigo|air\s*india|vistara|akasa|makemytrip|goibibo|yatra|cleartrip|hotel|airbnb|flight|railway|booking\.com)\b/i},
  {type: "expense", category: ["Utilities", "Bills"], pattern: /\b(?:airtel|jio|vi\b|vodafone|bsnl|act\s*fibernet|electricity|bescom|msedcl|tata\s*power|adani\s*elec|broadband|water\s*bill|gas\s*bill|mahanagar|indane|bharat\s*gas|recharge|postpaid|prepaid|dth)\b/i},
  {type: "expense", category: ["Subscriptions", "Entertainment"], pattern: /\b(?:netflix|spotify|youtube|prime\s*video|hotstar|apple\.com|icloud|google\s*one|chatgpt|openai|claude|anthropic|cursor|github|adobe|notion|microsoft|bookmyshow|pvr|inox)\b/i},
  {type: "expense", category: ["Health/medical", "Health", "Medical"], pattern: /\b(?:apollo|pharmeasy|1mg|netmeds|medplus|hospital|clinic|pharmacy|diagnostic|thyrocare|lal\s*path|doctor|dental)\b/i},
  {type: "expense", category: ["Insurance"], pattern: /\b(?:lic\b|hdfc\s*ergo|icici\s*lombard|star\s*health|niva\s*bupa|acko|policybazaar|tata\s*aia|max\s*life|bajaj\s*allianz|insurance)\b/i},
  {type: "expense", category: ["Clothing", "Shopping"], pattern: /\b(?:myntra|ajio|zara|uniqlo|h&m|westside|pantaloons|nykaa|decathlon|nike|adidas|life\s*style(?:\s+internation\w*)?|lifestyle)\b/i},
  {type: "expense", category: ["Home"], pattern: /\b(?:urban\s*company|ikea|pepperfry|rent|nobroker|maintenance|society)\b/i},
  {type: "expense", category: ["Debt"], pattern: /\b(?:emi\b|loan\s*repay|bajaj\s*finserv|nach\s*emi)\b/i},
  {type: "income", category: ["Paycheck", "Salary"], pattern: /\b(?:salary|payroll|stipend|wages)\b/i},
  {type: "income", category: ["Interest"], pattern: /\b(?:interest\s*(?:cr|credit|paid)?|int\.?\s*pd|savings\s*int)\b/i},
  {type: "income", category: ["Bonus"], pattern: /\b(?:bonus|incentive|variable\s*pay|dividend)\b/i},
];

export function suggestStatementCategory(type: Entry["type"], description: string, categories: string[]) {
  if (!description || (type !== "expense" && type !== "income" && type !== "refund")) return undefined;
  const group = type === "income" ? "income" : "expense";
  for (const rule of categoryRules) {
    if (rule.type !== group || !rule.pattern.test(description)) continue;
    const match = categories.find(cat => rule.category.some(target => target.toLowerCase() === cat.toLowerCase()));
    if (match) return match;
  }
  return undefined;
}

export function inferStatementRowSuggestion(item: Staged, ledger: Ledger): {
  type: "cardPayment" | "transfer";
  accountId: string;
  toId: string;
  label: string;
} | null {
  const note = (item.entry.note ?? "").toLowerCase();
  const current = ledger.accounts.find(a => a.id === item.statementAccountId);
  if (!current || item.match) return null;
  const banks = ledger.accounts.filter(a => a.type === "bank" && a.id !== current.id);
  const cards = ledger.accounts.filter(a => a.type === "credit" && a.id !== current.id);

  if (current.type === "credit" && item.signed > 0 &&
      /\b(?:payment\s*(?:received|thank\s*you|credited)?|bbps|cred|autopay|bill\s*payment|nach|ecs|neft|imps|rtgs)\b/i.test(note) &&
      !/\b(?:refund|cashback|reversal)\b/i.test(note)) {
    const matchedBank = banks.find(b =>
      note.includes(b.name.toLowerCase()) ||
      (field(b, "messageEnding") && note.includes(field(b, "messageEnding"))) ||
      institutionKeywords.some(k => k.id === field(b, "institution") && k.pattern.test(note))
    ) ?? (banks.length === 1 ? banks[0] : undefined);
    return {
      type: "cardPayment",
      accountId: matchedBank?.id ?? "",
      toId: current.id,
      label: matchedBank ? "Card repayment from " + matchedBank.name : "Mark as card repayment"
    };
  }

  if (current.type !== "credit" && item.signed < 0 && cards.length &&
      /\b(?:cred\b|credit\s*card|card\s*payment|card\s*repayment|card\s*settlement|cc\s*pay|sbi\s*card|hdfc\s*card|icici\s*card|axis\s*card|amex)\b/i.test(note)) {
    const matchedCard = cards.find(c =>
      note.includes(c.name.toLowerCase()) ||
      (field(c, "messageEnding") && note.includes(field(c, "messageEnding"))) ||
      institutionKeywords.some(k => (k.id === field(c, "institution") || k.pattern.test(c.name)) && k.pattern.test(note))
    ) ?? (cards.length === 1 ? cards[0] : undefined);
    if (matchedCard || cards.length) {
      return {
        type: "cardPayment",
        accountId: current.id,
        toId: matchedCard?.id ?? "",
        label: matchedCard ? "Card repayment to " + matchedCard.name : "Mark as card repayment"
      };
    }
  }

  if (current.type !== "credit" && banks.length && /\b(?:self\s*transfer|internal\s*transfer|funds?\s*transfer)\b/i.test(note)) {
    const other = banks.find(b => note.includes(b.name.toLowerCase()) || (field(b, "messageEnding") && note.includes(field(b, "messageEnding"))));
    return {
      type: "transfer",
      accountId: item.signed < 0 ? current.id : (other?.id ?? ""),
      toId: item.signed < 0 ? (other?.id ?? "") : current.id,
      label: other ? "Transfer with " + other.name : "Mark as account transfer"
    };
  }
  return null;
}

function detectReferenceColumn(labels: string[]) {
  const headers = labels.map(text => text.toLowerCase().replace(/[^a-z]/g, ""));
  const names = ["transactionid", "txnid", "transactionref", "chqrefno", "utrno", "utr", "rrn", "referenceno", "refno", "reference"];
  for (const name of names) {
    const exact = headers.indexOf(name);
    if (exact >= 0) return exact;
  }
  return headers.findIndex(h => h === "ref" || h.endsWith("refno") || h.endsWith("txnid"));
}

function mapStatementColumns(labels: string[]) {
  const headers = labels.map(text => text.toLowerCase().replace(/[^a-z]/g, ""));
  const col = (...names: string[]) => {
    for (const name of names) {const exact = headers.indexOf(name);if (exact >= 0) return exact;}
    return headers.findIndex(h => !h.includes("balance") && names.some(name => h.startsWith(name) || h.endsWith(name)));
  };
  const columns = Object.fromEntries(Object.entries(statementFields).map(([name, values]) => [name, col(...values)])) as StatementColumns;
  if (columns.amount === columns.debit || columns.amount === columns.credit) columns.amount = -1;
  return columns;
}

export function statementColumns(text: string) {
  const lines = text.split(/\r?\n/, 28).join("\n");
  const delimiters = ([",", ";", "\t"] as const).filter(delimiter => delimiter === "," || lines.includes(delimiter));
  let fallback: {table:string[][]; labels:string[]; columns:StatementColumns; headerRow:number} | undefined;
  let firstError: unknown;
  for (const delimiter of delimiters) {
    try {
      const parsed = csvParse(text, delimiter);
      const headerRow = parsed.slice(0, 25).findIndex(labels => {
        if (labels.length < 2) return false;
        const fields = mapStatementColumns(labels);
        return fields.date >= 0 && [fields.amount, fields.debit, fields.credit].some(index => index >= 0);
      });
      if (headerRow >= 0) {
        const labels = parsed[headerRow];
        const table = parsed.slice(headerRow + 1);
        while (table.length && /^(?:grand total|total(?:s| debit| credit)?|end of statement)$/i.test(table.at(-1)?.[0].trim() ?? "")) table.pop();
        return {table, labels, columns: mapStatementColumns(labels), headerRow};
      }
      const labels = parsed[0] ?? [];
      if (!fallback || labels.length > fallback.labels.length)
        fallback = {table:parsed.slice(1), labels, columns:mapStatementColumns(labels), headerRow:0};
    } catch (error) {firstError ??= error;}
  }
  if (fallback) return fallback;
  throw firstError;
}

export function inferStatementDateOrder(table: string[][], index: number) {
  if (index < 0) return undefined;
  let dayFirst = false, monthFirst = false;
  for (const line of table) {
    const match = /^(\d{1,2})[./-](\d{1,2})[./-]\d{2,4}(?:\s|$)/.exec(line[index]?.trim() ?? "");
    if (!match) continue;
    const a = Number(match[1]), b = Number(match[2]);
    if (a > 12 && a <= 31 && b >= 1 && b <= 12) dayFirst = true;
    if (b > 12 && b <= 31 && a >= 1 && a <= 12) monthFirst = true;
  }
  return dayFirst === monthFirst ? undefined : dayFirst ? "day-first" : "month-first";
}

type StatementOptions = {columns?: StatementColumns; debitPositive?: boolean};

export function reviewStatement(text: string, ledger: Ledger, accountId: string, asOf: string,
  dateOrder: "day-first" | "month-first" = "day-first", options?: StatementOptions) {
  const account = ledger.accounts.find(a => a.id === accountId);
  if (!account) throw new Error("Choose an account first.");
  const {table, columns, labels, headerRow} = statementColumns(text);
  const {date, note, debit, credit, amount, direction} = options?.columns ?? columns;
  const referenceCol = detectReferenceColumn(labels);
  const selectedColumns = [date, note, debit, credit, amount, direction].filter(index => index >= 0);
  if (selectedColumns.some(index => !Number.isInteger(index) || index >= labels.length) || new Set(selectedColumns).size !== selectedColumns.length)
    throw new Error("Map each statement field to a different column.");
  if (date < 0 || (amount < 0 && debit < 0 && credit < 0)) throw new Error("CSV needs a Date column and Amount or Debit / Credit columns.");
  if (!table.length) throw new Error("This statement contains no transaction rows.");
  if (table.length > 5000) throw new Error("Import no more than 5,000 statement rows at a time.");
  const byMovement = new Map<number, Entry[]>(), categoriesByDescription = new Map<string, Set<string>>();
  const categoryKey = (type: string, description?: string) => type + ":" + normalizeDescription(description);
  for (const recorded of ledger.transactions) {
    const movement = statementMovement(recorded, accountId);
    if (!movement) continue;
    const neighbors = byMovement.get(movement) ?? [];
    neighbors.push(recorded);
    byMovement.set(movement, neighbors);
    if (recorded.category && normalizeDescription(recorded.note)) {
      const key = categoryKey(recorded.type, recorded.note);
      const common = categoriesByDescription.get(key) ?? new Set<string>();
      common.add(recorded.category);
      categoriesByDescription.set(key, common);
    }
  }
  const seen = new Set<string>();
  const entries: Staged[] = [], issues: string[] = [];
  for (const [i, line] of table.entries()) {
    try {
      const posted = bankDate(line[date] ?? "", dateOrder);
      if (posted < account.openingDate || posted > asOf) throw new Error("The date must be within the account's recorded history.");
      const dr = debit >= 0 ? Math.abs(numeric(line[debit] ?? "")) : 0, cr = credit >= 0 ? Math.abs(numeric(line[credit] ?? "")) : 0;
      if (dr && cr) throw new Error("The row contains both a debit and a credit.");
      let signed = amount >= 0 ? numeric(line[amount] ?? "") : 0;
      if (options?.debitPositive && !/(?:cr|dr)\.?$/i.test((line[amount] ?? "").trim())) signed = -signed;
      const mode = direction >= 0 ? (line[direction] ?? "").toLowerCase().trim().replace(/^(dr|cr)\.$/, "$1") : "";
      if (/^(dr|debit|expense|withdrawal)$/.test(mode)) signed = -Math.abs(signed);
      else if (/^(cr|credit|income|deposit|refund)$/.test(mode)) signed = Math.abs(signed);
      else if (mode) throw new Error("Unrecognized debit / credit direction.");
      if ((dr || cr) && signed && minor(Math.abs(signed)) !== minor(dr || cr))
        throw new Error("The amount disagrees with the debit or credit column.");
      if ((dr && /^(cr|credit|income|deposit|refund)$/.test(mode)) || (cr && /^(dr|debit|expense|withdrawal)$/.test(mode)))
        throw new Error("The direction disagrees with the debit or credit column.");
      const incoming = cr > 0 || (!dr && signed > 0);
      const type = incoming ? account.type === "credit" ? "refund" : "income" : "expense";
      const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
      const description = (note >= 0 ? line[note] : "")?.trim().slice(0, 1200) || "";
      const remembered = categoriesByDescription.get(categoryKey(type, description));
      const category = (remembered?.size === 1 ? categories.find(value => remembered.has(value)) : undefined) ||
        suggestStatementCategory(type, description, categories) ||
        categories.find(c => c === (type === "income" ? "Other" : "Other Expenses")) || categories[0];
      const rawRef = referenceCol >= 0 ? (line[referenceCol] ?? "").trim() : "";
      const transactionRef = (rawRef && !/^[xX*•-]+$/.test(rawRef) && rawRef.length <= 80 ? rawRef : "") || extractTransactionReference(description);
      const entry: Entry = {id: crypto.randomUUID(), type, date: posted, amount: dr || cr || Math.abs(signed), accountId,
        category, toId: "", note: description || "Statement entry", source: "statement",
        ...(transactionRef ? {transactionRef} : {})};
      if (minor(entry.amount) <= 0) throw new Error("The transaction amount must be positive.");
      const key = signature(entry);
      if (seen.has(key)) throw new Error("The file contains a duplicate transaction. Review it before importing.");
      seen.add(key);
      const signedAmount = minor(entry.amount) * (incoming ? 1 : -1);
      const possible = (byMovement.get(signedAmount) ?? []).filter(t => withinPostingDay(t.date, entry.date));
      const sameDescription = possible.filter(t => t.date === entry.date && normalizeDescription(t.note) === normalizeDescription(entry.note));
      const match = sameDescription.length === 1 ? sameDescription[0].id : "";
      const needsClassification = /\b(?:neft|imps|rtgs|self transfer|funds? transfer|card payment|payment received|payment thank you|card repayment|card settlement)\b/i.test(entry.note ?? "");
      entries.push({entry, match, possible: !match && (possible.length || needsClassification) ? possible.length === 1 ? possible[0].id : "review" : "",
        selected: !match && possible.length === 0 && !needsClassification, statementAccountId: accountId, signed: signedAmount});
    } catch (error) {issues.push("Statement row " + (i + headerRow + 2) + " · " + (error instanceof Error ? error.message : "Invalid row."));}
  }
  return {entries, issues};
}

export function parseStatement(text: string, ledger: Ledger, accountId: string, asOf: string,
  dateOrder: "day-first" | "month-first" = "day-first", options?: StatementOptions) {
  const {entries, issues} = reviewStatement(text, ledger, accountId, asOf, dateOrder, options);
  if (issues.length) throw new Error(issues[0]);
  return entries;
}

export function importStatement(ledger: Ledger, staged: Staged[], filename: string, text: string, asOf: string, archive = true): Ledger {
  let next = structuredClone(ledger);
  const reconciled = {...row(row(next.settings.dailyV6).reconciled)};
  const signatures = new Set(next.transactions.map(signature));
  const importedRows = new Set(next.transactions.map(entry => field(entry, "importRowKey")).filter(Boolean));
  const matchedMovements = new Set<string>();
  for (const item of staged) {
    if (!item.selected && !item.match) continue;
    const target = item.match && next.transactions.find(t => t.id === item.match);
    if (item.match && (!target || !withinPostingDay(target.date, item.entry.date) || statementMovement(target, item.statementAccountId) !== item.signed))
      throw new Error("A reconciliation match changed. Review the preview.");
    if (target) {
      const movement = JSON.stringify([item.statementAccountId, target.id]);
      if (matchedMovements.has(movement)) throw new Error("Two statement rows match the same recorded entry. Choose a different match for one of the rows.");
      matchedMovements.add(movement);
      reconciled[target.id] = {at: asOf, source: filename};
      continue;
    }
    if (statementMovement(item.entry, item.statementAccountId) !== item.signed) throw new Error("The classified transfer direction does not agree with the statement.");
    const key = signature(item.entry);
    const importedKey = field(item.entry, "importRowKey");
    if (importedKey && importedRows.has(importedKey)) throw new Error("This statement row has already been imported. Match the recorded entry or exclude the row.");
    if (signatures.has(key)) throw new Error("A matching transaction now exists. Preview the file again.");
    signatures.add(key);
    if (importedKey) importedRows.add(importedKey);
    next.transactions.push(item.entry);
    reconciled[item.entry.id] = {at: asOf, source: filename};
  }
  next.settings.dailyV6 = {...row(next.settings.dailyV6), reconciled};
  if (archive) next.settings.statementArchives = [...rows(next.settings.statementArchives), {
    id: crypto.randomUUID(), name: filename.slice(0, 120), importedAt: new Date().toISOString(), text, accountId: staged[0]?.statementAccountId ?? ""
  }];
  next = matchRecordedBills(next, asOf);
  return validateFinance(next, asOf);
}

export function base64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}
export function unbase64(text: string) {
  const decoded = atob(text);
  return Uint8Array.from(decoded, char => char.charCodeAt(0));
}
export function download(name: string, content: string | Blob) {
  if (isAndroid()) {
    void downloadOnAndroid(name, typeof content === "string" ? new Blob([content], {type:"application/json"}) : content)
      .catch(error => window.dispatchEvent(new CustomEvent("atlas-export-status", {detail:{error:String(error)}})));
    return;
  }
  if (isDesktop()) {
    void desktopDownload(name, typeof content === "string" ? new Blob([content], {type: "application/json"}) : content)
      .catch(error => window.dispatchEvent(new CustomEvent("atlas-export-status", {detail: {error: String(error)}})));
    return;
  }
  const url = URL.createObjectURL(typeof content === "string" ? new Blob([content], {type: "application/json"}) : content);
  const link = document.createElement("a");
  link.href = url;link.download = name;link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function attachReceipt(ledger: Ledger, transactionId: string, file: File): Promise<Ledger> {
  if (!ledger.transactions.some(t => t.id === transactionId)) throw new Error("Choose a recorded transaction.");
  if (!["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(file.type) || file.size > 4_000_000)
    throw new Error("Choose a PNG, JPEG, WEBP or PDF no larger than 4 MB.");
  const receipts = rows(ledger.receipts);
  if (receipts.length >= 100 || receipts.reduce((size, item) => size + Number(item.size || 0), file.size) > 15_000_000)
    throw new Error("The attachment limit is 100 files and 15 MB per workspace. Export an archive before removing older attachments.");
  const receipt = {id: crypto.randomUUID(), txId: transactionId, name: file.name.slice(0, 120), type: file.type, size: file.size,
    data: base64(new Uint8Array(await file.arrayBuffer())), at: new Date().toISOString()};
  return {...ledger, receipts: [...receipts, receipt]};
}

// Legacy archives use ordinary ZIP entries. Limit both compressed and expanded sizes.
export async function readLegacyArchive(file: File): Promise<Ledger> {
  if (file.size > 30_000_000) throw new Error("Choose an archive smaller than 30 MB.");
  const data = new Uint8Array(await file.arrayBuffer()), view = new DataView(data.buffer), files = new Map<string, Uint8Array>();
  let offset = 0, expanded = 0;
  while (offset + 30 <= data.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true), method = view.getUint16(offset + 8, true);
    const compressed = view.getUint32(offset + 18, true), size = view.getUint32(offset + 22, true);
    const nameSize = view.getUint16(offset + 26, true), extra = view.getUint16(offset + 28, true);
    expanded += size;
    if (flags & 9 || expanded > 30_000_000 || files.size >= 120 || offset + 30 + nameSize + extra + compressed > data.length)
      throw new Error("Unsupported or oversized ZIP entry. Export an unencrypted legacy data-and-receipts archive.");
    const name = new TextDecoder().decode(data.subarray(offset + 30, offset + 30 + nameSize));
    const bytes = data.slice(offset + 30 + nameSize + extra, offset + 30 + nameSize + extra + compressed);
    let output: Uint8Array;
    if (method === 0) output = bytes;
    else if (method === 8) {
      const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      const chunks: Uint8Array[] = [];let count = 0;
      for (;;) {const item = await reader.read();if (item.done) break;count += item.value.length;if (count > size || count > 30_000_000) {await reader.cancel();throw new Error("Expanded ZIP entry exceeds its size limit.");}chunks.push(item.value);}
      output = new Uint8Array(count);let position = 0;for (const chunk of chunks) {output.set(chunk, position);position += chunk.length;}
    } else throw new Error("Unsupported ZIP compression.");
    if (output.length !== size || checksum(output) !== view.getUint32(offset + 14, true)) throw new Error("An archive entry failed its integrity check.");
    if (files.has(name)) throw new Error("The archive contains duplicate filenames.");
    files.set(name, output);
    offset += 30 + nameSize + extra + compressed;
  }
  let ledger: Ledger | undefined;
  for (const [name, bytes] of files) if (name.toLowerCase().endsWith(".json")) {
    try {ledger = importLedger(JSON.parse(new TextDecoder().decode(bytes)));break;} catch {}
  }
  if (!ledger) throw new Error("This ZIP does not contain a Finance Atlas JSON ledger.");
  const manifestBytes = files.get("receipt_manifest.json");
  if (manifestBytes) {
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    if (!Array.isArray(manifest) || manifest.length > 100) throw new Error("Invalid receipt manifest.");
    const attachments = manifest.map(item => {
      const record = row(item), bytes = files.get(field(record, "path"));
      if (!bytes || bytes.length > 4_000_000 || !["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(field(record, "type")))
        throw new Error("A receipt is missing or unsupported. The archive has not been imported.");
      return {id: field(record, "id") || crypto.randomUUID(), txId: field(record, "transactionId"), name: field(record, "name"),
        type: record.type, size: bytes.length, data: base64(bytes), at: new Date().toISOString()};
    });
    ledger = {...ledger, receipts: [...rows(ledger.receipts), ...attachments]};
  }
  return ledger;
}

function checksum(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value >>> 1 ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function receiptArchive(ledger: Ledger): Blob {
  const encoder = new TextEncoder(), receipts = rows(ledger.receipts);
  const manifest = receipts.map((receipt, i) => ({id: receipt.id, transactionId: receipt.txId, name: receipt.name, type: receipt.type,
    path: "receipts/" + i + "_" + field(receipt, "name").replace(/[^a-zA-Z0-9.()_ -]/g, "_")}));
  const entries: [string, Uint8Array][] = [
    ["Finance_Atlas_Data.json", encoder.encode(JSON.stringify({app: "Finance Atlas", state: {...ledger, receipts: []}}))],
    ["receipt_manifest.json", encoder.encode(JSON.stringify(manifest))]
  ];
  for (let i = 0; i < receipts.length; i++) entries.push([manifest[i].path, unbase64(field(receipts[i], "data"))]);
  return zipFiles(entries);
}

export function zipFiles(entries: [string, Uint8Array][]): Blob {
  const encoder = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [], directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const [filename, data] of entries) {
    const name = encoder.encode(filename), crc = checksum(data), header = new Uint8Array(30 + name.length), local = new DataView(header.buffer);
    local.setUint32(0, 0x04034b50, true);local.setUint16(4, 20, true);local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true);local.setUint32(18, data.length, true);local.setUint32(22, data.length, true);local.setUint16(26, name.length, true);header.set(name, 30);
    const record = new Uint8Array(46 + name.length), central = new DataView(record.buffer);
    central.setUint32(0, 0x02014b50, true);central.setUint16(4, 20, true);central.setUint16(6, 20, true);central.setUint16(8, 0x0800, true);
    central.setUint32(16, crc, true);central.setUint32(20, data.length, true);central.setUint32(24, data.length, true);central.setUint16(28, name.length, true);central.setUint32(42, offset, true);record.set(name, 46);
    parts.push(header, new Uint8Array(data));directory.push(record);offset += header.length + data.length;
  }
  const end = new Uint8Array(22), trailer = new DataView(end.buffer);
  trailer.setUint32(0, 0x06054b50, true);trailer.setUint16(8, entries.length, true);trailer.setUint16(10, entries.length, true);
  trailer.setUint32(12, directory.reduce((size, item) => size + item.length, 0), true);trailer.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], {type: "application/zip"});
}

export function migrateEmiBackup(input: unknown, base: Ledger, asOf: string): Ledger {
  const old = row(row(input).state ?? input);
  if (!Array.isArray(old.loans) || !Array.isArray(old.payments) || base.loans.length) throw new Error("Import an EMI Control Room backup into a workspace without existing EMI plans.");
  const next = structuredClone(base), mappings = new Map<unknown, string>(), accounts = row(old.accounts);
  for (const [key, type] of [["creditCards", "credit"], ["savingsAccounts", "bank"]] as const) for (const item of rows(accounts[key])) {
    let a = next.accounts.find(a => a.name.toLowerCase() === field(item, "name").toLowerCase() && a.type === type);
    if (!a) {
      a = {id: crypto.randomUUID(), name: field(item, "name"), type, opening: 0, openingDate: "1900-01-01", statementDay: 15, dueDay: 5, dueOffset: 1, limit: 0};
      next.accounts.push(a);
    }
    mappings.set(item.id, a.id);
  }
  for (const item of rows(old.loans)) {
    const kind = /credit card|no.cost/i.test(field(item, "category")) ? "credit" : "bank";
    const category = next.categories.expense.includes(field(item, "category")) ? field(item, "category") : "Debt";
    next.loans.push({...item, id: String(item.id), title: field(item, "title"), kind, emi: Number(item.emi), financed: Number(item.financed) || 0,
      installments: Number(item.installments), previouslyPaid: Number(item.previouslyPaid) || 0, firstDue: field(item, "firstDue"), category,
      bankId: mappings.get(item.savingsAccountId) || "", cardId: mappings.get(item.creditCardId) || ""});
  }
  for (const item of rows(old.payments)) {
    const l = next.loans.find(l => l.id === item.loanId);
    if (!l) throw new Error("An imported EMI payment has no matching plan.");
    next.transactions.push({...item, id: crypto.randomUUID(), type: "expense", date: field(item, "paidOn"), amount: Number(item.amount), category: String(l.category),
      accountId: String(l.kind === "credit" ? l.cardId : mappings.get(item.savingsAccountId) || l.bankId), installment: Number(item.installment), loanId: String(l.id),
      note: field(l, "title") + " · migrated EMI #" + item.installment, toId: ""});
  }
  next.settings.emiBudget = Number(row(old.settings).budget) || 0;
  return validateFinance(next, asOf);
}
