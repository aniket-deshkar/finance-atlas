import {parseFinancialAlert, type AlertSuggestion} from "./alert-parser.ts";
import {field, type Account, type Ledger} from "./ledger.ts";

export type ReceivedMessage = {body: string; receivedAt?: string};
export type MessageDraft = AlertSuggestion & {
  fingerprint: string;
  dateFromInbox: boolean;
  accountKind: "bank" | "credit" | "";
  paymentMode: "UPI" | "Bank transfer" | "Credit card" | "Other";
  needsTypeReview: boolean;
};

export async function mapTransactionMessage(message: ReceivedMessage): Promise<MessageDraft | undefined> {
  const body = message.body.trim().replace(/\s+/g, " ");
  const safe = body.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
  let parsed: AlertSuggestion;
  try { parsed = parseFinancialAlert(safe); } catch { return; }
  if (!parsed.type || !parsed.amount || parsed.uncertainStatus) return;
  const received = message.receivedAt && new Date(message.receivedAt);
  const receivedDate = received && Number.isFinite(received.getTime()) ? new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(received) : "";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(safe.trim().toLowerCase().replace(/\s+/g, " ")));
  const card = /\bcard\b/i.test(safe);
  return {...parsed, date: parsed.date || receivedDate, dateFromInbox: Boolean(!parsed.date && receivedDate),
    fingerprint: Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join(""),
    accountKind: card ? "credit" : /\b(?:a\/?c|account|upi)\b/i.test(safe) ? "bank" : "",
    paymentMode: /\bupi\b/i.test(safe) ? "UPI" : card ? "Credit card" : /\b(?:neft|rtgs|imps)\b/i.test(safe) ? "Bank transfer" : "Other",
    needsTypeReview: /\b(?:transfer(?:red)?|repay(?:ment|s)?|payment\b.{0,55}\breceived|your own|self\s+transfer)\b/i.test(safe),
  };
}

export function matchingMessageAccount(accounts: Account[], draft: MessageDraft) {
  if (!draft.accountHint) return;
  const matches = accounts.filter(account => account.type !== "cash" && (!draft.accountKind || account.type === draft.accountKind) &&
    field(account, "messageEnding") === draft.accountHint);
  if (matches.length === 1) return matches[0];
}

export function recordedMessageFingerprints(ledger: Ledger): string[] {
  const saved = ledger.settings.messageImports;
  return Array.isArray(saved) ? saved.filter(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) : [];
}

export function recordMessage(ledger: Ledger, fingerprint: string, record: () => Ledger): Ledger {
  const saved = recordedMessageFingerprints(ledger);
  if (saved.includes(fingerprint)) throw Error("This message is already linked to a recorded transaction.");
  const updated = record();
  return {...updated, settings:{...updated.settings, messageImports:[...saved,fingerprint]}};
}
