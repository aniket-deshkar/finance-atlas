import {checkedJson, cloudConfigured, cloudConnected, cloudFetch, json} from "./cloud.ts";
import type {EntryKind, Ledger} from "./ledger.ts";

export type AiMailClassification = {
  verdict: "transaction" | "irrelevant" | "needs_clarification";
  type: EntryKind | "";
  merchant: string;
  category: string;
  accountId: string;
  referenceId: string;
  reason: string;
};

export function scrubMailForClassifier(rawText: string): string {
  return rawText
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\b(?:otp|one[- ]time\s+(?:password|passcode|code)|upi\s+pin|passcode)\b[^.\n]{0,40}/gi, "[redacted]")
    .replace(/\b(?:available|avail|avl|closing|outstanding|remaining|current)?\s*(?:balance|bal|limit)\s*(?:is|of|:|-)?\s*(?:₹|INR|Rs\.?)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/gi, "[balance redacted]")
    .replace(/\b(?:a\/?c|account|card)(?:\s+(?:no\.?|number|ending|ending\s+in))?\s*[:#-]?\s*[xX*•0-9-]{4,18}(\d{4})\b/gi, "$1 [acct]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[id redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1100);
}

export async function classifyScrubbedMailWithAi(params: {
  rawText: string;
  ledger: Ledger;
  signal?: AbortSignal;
}): Promise<AiMailClassification | null> {
  if (!cloudConfigured || !cloudConnected()) return null;
  const snippet = scrubMailForClassifier(params.rawText);
  if (!snippet) return null;

  const response = await cloudFetch("/v1/ai/classify-mail", json({
    id: crypto.randomUUID(),
    snippet,
    categories: {
      expense: params.ledger.categories.expense.slice(0, 60),
      income: params.ledger.categories.income.slice(0, 60),
    },
    accounts: params.ledger.accounts.slice(0, 25).map(a => ({
      id: a.id,
      name: a.name.slice(0, 100),
      type: a.type,
    })),
  }, params.signal));

  const data = await checkedJson<{classification?: AiMailClassification}>(response);
  return data.classification ?? null;
}
