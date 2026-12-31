import {extractTransactionReference, parseFinancialAlert} from "./alert-parser.ts";
import {detectVehicleForText, linkTransactionToVehicle, withVehicleRuleLearned} from "./assets.ts";
import {saveTransaction} from "./finance.ts";
import {detectStatementAccount, reviewStatement, suggestStatementCategory} from "./files.ts";
import {duplicateEntry, field, row, rows, type Account, type Entry, type EntryKind, type Ledger, type PlaceLocation} from "./ledger.ts";
import {mapTransactionMessage, matchingMessageAccount, recordedMessageFingerprints, recordMessage} from "./message-import.ts";
import {canonicalMerchantName} from "./quick-add.ts";
import type {GmailAlertMessage, GmailAttachmentMeta} from "./google-workspace.ts";
import type {AiMailClassification} from "./mail-classifier.ts";

export type GmailQueueStatus = "clarify" | "flagged";
export type MissingClarificationField = "accountId" | "toId" | "category" | "type" | "date" | "amount" | "password";

export type GmailQueueItem = {
  id: string;
  sourceKind: "email-alert" | "statement-row" | "locked-pdf";
  status: GmailQueueStatus;
  missingFields: MissingClarificationField[];
  reason: string;
  subject: string;
  receivedAt?: string;
  date: string;
  type: EntryKind | "";
  amount: number;
  accountId: string;
  toId?: string;
  category: string;
  note: string;
  transactionRef: string;
  paymentMode: string;
  fingerprint?: string;
  gmailMessageId?: string;
  attachmentMeta?: GmailAttachmentMeta & {documentId?: string};
  importRowKey?: string;
  importDocumentId?: string;
  vehicleId?: string;
  vehicleClassification?: string;
  snippet?: string;
  createdAt: string;
};

export type GmailAutoLogEntry = {
  id: string;
  entryId: string;
  date: string;
  amount: number;
  accountId: string;
  category: string;
  note: string;
  transactionRef: string;
  sourceKind: "email-alert" | "statement-row";
  at: string;
};

export type StatementImportInput = {
  meta: GmailAttachmentMeta;
  csvText?: string;
  documentId?: string;
  locked?: boolean;
  detectedAccountId?: string;
};

const noisePatterns: {pattern: RegExp; reason: string}[] = [
  {pattern: /\b(?:otp|one[- ]time\s+(?:password|passcode|code)|(?:verification|security|authentication)\s+code|upi\s+pin)\b/i, reason: "Security or OTP verification message"},
  {pattern: /\b(?:failed|unsuccessful|declined|reversed|pending|scheduled|attempted|not\s+(?:debited|credited|processed))\b/i, reason: "Pending, failed, or reversed notice (not posted)"},
  {pattern: /\b(?:e-?mandate|autopay\s+(?:setup|mandate|registered|created)|standing\s+instruction\s+registered)\b/i, reason: "Mandate or autopay setup notice (no debit)"},
  {pattern: /\b(?:pre-?approved|cashback\s+offer|apply\s+now|upgrade\s+your\s+card|credit\s+limit\s+increase|rewards?\s+points?\s+expiring|e-?statement\s+(?:is\s+)?ready|password\s+to\s+open)\b/i, reason: "Promotional email or statement ready notice"},
];

const institutionKeywords: {id: string; pattern: RegExp}[] = [
  {id: "hdfc", pattern: /\bhdfc\b/i},
  {id: "sbin", pattern: /\b(?:sbi|state bank)\b/i},
  {id: "icic", pattern: /\bicici\b/i},
  {id: "utib", pattern: /\baxis\b/i},
  {id: "kkbk", pattern: /\bkotak\b/i},
  {id: "indb", pattern: /\bindusind\b/i},
  {id: "scbl", pattern: /\bstandard chartered\b/i},
];

export function gmailReviewQueue(ledger: Ledger): GmailQueueItem[] {
  return rows(ledger.settings.gmailReviewQueue) as GmailQueueItem[];
}

export function gmailAutoLog(ledger: Ledger): GmailAutoLogEntry[] {
  return rows(ledger.settings.gmailAutoLog) as GmailAutoLogEntry[];
}

export function gmailProcessedIds(ledger: Ledger): string[] {
  const list = ledger.settings.gmailProcessedIds;
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

export function extractAlertMerchant(body: string, subject = ""): string {
  const cleaned = body.replace(/(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s+/g, " ").trim();
  const patterns = [
    /\b(?:at|to|towards|paid\s+to|sent\s+to|by)\s+([A-Za-z0-9][A-Za-z0-9&._@\/ -]{1,50}?)(?=\s+(?:on|via|for|ref|upi|utr|rrn|avl|avail|available|not|if)\b|[.,;]|\s*$)/i,
    /\bmerchant\s*[:-]\s*([A-Za-z0-9][A-Za-z0-9&._ -]{1,50})/i,
    /\bVPA\s+([A-Za-z0-9._-]+@[A-Za-z0-9]+)/i,
  ];
  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (match?.[1]) {
      const candidate = match[1].trim().replace(/[-–:|.]+$/, "").trim();
      if (candidate.length >= 2 && !/^(?:your|the|a\/c|account|card|inr|rs\.?)$/i.test(candidate)) {
        return candidate.slice(0, 80);
      }
    }
  }
  const cleanSubj = subject.replace(/^(?:re|fwd?)\s*:\s*/gi, "").replace(/\b(?:transaction|debit|credit|bank|upi|card)?\s*alert\s*[:-]?\s*/gi, "").trim();
  return (cleanSubj || "Gmail transaction").slice(0, 80);
}

export function detectIrrelevantReason(body: string, subject = ""): string {
  const corpus = `${subject} ${body}`.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
  for (const rule of noisePatterns) {
    if (rule.pattern.test(corpus)) return rule.reason;
  }
  return "";
}

export function resolveAccountForGmailItem(
  ledger: Ledger,
  body: string,
  subject: string,
  draft?: Parameters<typeof matchingMessageAccount>[1]
): Account | undefined {
  if (draft) {
    const exact = matchingMessageAccount(ledger.accounts, draft);
    if (exact) return exact;
  }
  const corpus = `${subject} ${body}`.toLowerCase();
  const candidates = ledger.accounts.filter(acc => acc.type !== "cash" && (!draft?.accountKind || acc.type === draft.accountKind));
  const matched = candidates.filter(acc => {
    const inst = field(acc, "institution") || institutionKeywords.find(k => k.pattern.test(acc.name))?.id;
    const instMatch = inst ? institutionKeywords.some(k => k.id === inst && k.pattern.test(corpus)) : false;
    return corpus.includes(acc.name.toLowerCase()) || instMatch;
  });
  return matched.length === 1 ? matched[0] : undefined;
}

export function resolveCategoryForGmailItem(
  ledger: Ledger,
  type: EntryKind | "",
  description: string,
  accountId: string
): string {
  if (!type || type === "transfer" || type === "cardPayment") return "";
  const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
  const normalizedDesc = canonicalMerchantName(description, ledger).toLowerCase();
  const rawLower = description.toLowerCase();

  // 1. User-confirmed rules (account-specific first, then any account)
  const automation = row(ledger.settings.statementAutomation);
  const accountEntries = accountId ? [row(automation[accountId])] : [];
  const otherEntries = Object.entries(automation).filter(([id]) => id !== accountId).map(([, val]) => row(val));
  for (const entry of [...accountEntries, ...otherEntries]) {
    for (const rule of rows(entry.rules)) {
      const ruleNote = field(rule, "note").trim().toLowerCase();
      const cat = field(rule, "category");
      if (rule.type === type && ruleNote && (normalizedDesc.includes(ruleNote) || rawLower.includes(ruleNote)) && categories.includes(cat)) {
        return cat;
      }
    }
  }

  // 2. Historical consensus for this canonical merchant
  if (normalizedDesc) {
    const matchedCats = new Set<string>();
    for (const tx of ledger.transactions) {
      if (tx.type !== type || !tx.category || !categories.includes(tx.category)) continue;
      if (canonicalMerchantName(tx.note || "", ledger).toLowerCase() === normalizedDesc) {
        matchedCats.add(tx.category);
      }
    }
    if (matchedCats.size === 1) return [...matchedCats][0];
  }

  // 3. Built-in merchant regex rules
  const suggested = suggestStatementCategory(type, description, categories);
  if (suggested) return suggested;

  // 4. Direct category name match
  const direct = categories.find(cat => rawLower.includes(cat.toLowerCase()));
  return direct || "";
}

function hasRecordedTransactionRef(ledger: Ledger, accountId: string, ref: string): boolean {
  const clean = ref.trim().toLowerCase();
  if (clean.length < 6) return false;
  return ledger.transactions.some(tx =>
    (!accountId || tx.accountId === accountId) &&
    field(tx, "transactionRef").trim().toLowerCase() === clean
  );
}

function withRuleLearned(ledger: Ledger, accountId: string, note: string, type: EntryKind, category: string): Ledger {
  const key = canonicalMerchantName(note, ledger).trim().toLowerCase().slice(0, 160);
  if (!accountId || !key || !category || (type !== "expense" && type !== "income")) return ledger;
  const automation = row(ledger.settings.statementAutomation);
  const previous = row(automation[accountId]);
  const rules = rows(previous.rules).filter(r => field(r, "note").toLowerCase() !== key || r.type !== type);
  return {
    ...ledger,
    settings: {
      ...ledger.settings,
      statementAutomation: {
        ...automation,
        [accountId]: {
          ...previous,
          rules: [...rules, {note: key, type, category}],
        },
      },
    },
  };
}

export async function runGmailAutopilotOnLedger(params: {
  ledger: Ledger;
  asOf: string;
  messages: GmailAlertMessage[];
  statements?: StatementImportInput[];
  autoPost?: boolean;
  classifyWithAi?: (input: {rawText: string; ledger: Ledger}) => Promise<AiMailClassification | null>;
}): Promise<{
  ledger: Ledger;
  autoPosted: number;
  queuedClarify: number;
  flaggedIrrelevant: number;
  skippedExisting: number;
}> {
  let next = structuredClone(params.ledger);
  const autoPost = params.autoPost !== false;
  const previouslyProcessed = new Set(gmailProcessedIds(next));
  const processed = new Set(previouslyProcessed);
  const queue = [...gmailReviewQueue(next)];
  const queueIds = new Set(queue.map(item => item.id));
  const autoLog = [...gmailAutoLog(next)];
  const importedRowKeys = new Set(next.transactions.map(t => field(t, "importRowKey")).filter(Boolean));
  const now = new Date().toISOString();

  let autoPosted = 0;
  let queuedClarify = 0;
  let flaggedIrrelevant = 0;
  let skippedExisting = 0;

  const enqueue = (item: GmailQueueItem) => {
    if (queueIds.has(item.id) || previouslyProcessed.has(item.id)) return false;
    queue.unshift(item);
    queueIds.add(item.id);
    return true;
  };

  // Phase 1: Attached Statements (PDF / CSV / TSV / TXT)
  for (const stmt of params.statements ?? []) {
    const attId = `att:${stmt.meta.messageId}:${stmt.meta.attachmentId}`;
    if (processed.has(attId) || queueIds.has(attId)) {
      skippedExisting++;
      continue;
    }

    if (stmt.locked) {
      if (enqueue({
        id: attId,
        sourceKind: "locked-pdf",
        status: "clarify",
        missingFields: ["password"],
        reason: `Statement "${stmt.meta.filename}" is password-protected and did not match saved passwords.`,
        subject: stmt.meta.subject,
        receivedAt: stmt.meta.receivedAt,
        date: stmt.meta.receivedAt?.slice(0, 10) || params.asOf,
        type: "",
        amount: 0,
        accountId: stmt.detectedAccountId || "",
        category: "",
        note: stmt.meta.filename,
        transactionRef: "",
        paymentMode: "Other",
        gmailMessageId: stmt.meta.messageId,
        attachmentMeta: {...stmt.meta, ...(stmt.documentId ? {documentId: stmt.documentId} : {})},
        createdAt: now,
      })) queuedClarify++;
      continue;
    }

    if (!stmt.csvText) continue;

    const detected = stmt.detectedAccountId
      ? {accountId: stmt.detectedAccountId}
      : detectStatementAccount(stmt.meta.filename, stmt.csvText, next);
    const accountId = detected?.accountId || "";

    if (!accountId) {
      if (enqueue({
        id: attId,
        sourceKind: "locked-pdf",
        status: "clarify",
        missingFields: ["accountId"],
        reason: `Choose the bank or credit card account for statement "${stmt.meta.filename}".`,
        subject: stmt.meta.subject,
        receivedAt: stmt.meta.receivedAt,
        date: stmt.meta.receivedAt?.slice(0, 10) || params.asOf,
        type: "",
        amount: 0,
        accountId: "",
        category: "",
        note: stmt.meta.filename,
        transactionRef: "",
        paymentMode: "Other",
        gmailMessageId: stmt.meta.messageId,
        attachmentMeta: {...stmt.meta, ...(stmt.documentId ? {documentId: stmt.documentId} : {})},
        createdAt: now,
      })) queuedClarify++;
      continue;
    }

    let reviewed: ReturnType<typeof reviewStatement>;
    try {
      reviewed = reviewStatement(stmt.csvText, next, accountId, params.asOf);
    } catch {
      continue;
    }

    for (let i = 0; i < reviewed.entries.length; i++) {
      const staged = reviewed.entries[i];
      const ref = field(staged.entry, "transactionRef");
      const rowHashKey = `${attId}:row:${i}:${staged.entry.date}:${staged.entry.amount}`;
      if (staged.match || (staged.entry.importRowKey && importedRowKeys.has(field(staged.entry, "importRowKey"))) ||
          (ref && hasRecordedTransactionRef(next, accountId, ref)) || duplicateEntry(next, staged.entry, params.asOf)) {
        skippedExisting++;
        continue;
      }
      if (processed.has(rowHashKey) || queueIds.has(rowHashKey)) {
        skippedExisting++;
        continue;
      }

      const rawNote = canonicalMerchantName(staged.entry.note || "", next) || staged.entry.note || "Statement entry";
      const mappedCategory = resolveCategoryForGmailItem(next, staged.entry.type, rawNote, accountId);
      const vehicleMatch = detectVehicleForText(next, `${stmt.meta.subject} ${rawNote}`);
      const missingFields: MissingClarificationField[] = [];
      if (staged.possible) missingFields.push("type");
      if (!mappedCategory) missingFields.push("category");

      if (autoPost && missingFields.length === 0) {
        try {
          const entryToSave: Entry = {
            ...staged.entry,
            id: crypto.randomUUID(),
            note: rawNote,
            category: mappedCategory,
            importRowKey: rowHashKey,
            ...(stmt.documentId ? {importDocumentId: stmt.documentId} : {}),
            importSource: "gmail-statement-auto",
            gmailMessageId: stmt.meta.messageId,
          };
          next = saveTransaction(next, entryToSave, params.asOf);
          if (vehicleMatch && (entryToSave.type === "expense" || entryToSave.type === "refund")) {
            next = linkTransactionToVehicle(next, {
              transactionId: entryToSave.id,
              vehicleId: vehicleMatch.vehicleId,
              classification: vehicleMatch.classification,
            });
          }
          processed.add(rowHashKey);
          importedRowKeys.add(rowHashKey);
          autoPosted++;
          autoLog.unshift({
            id: rowHashKey,
            entryId: entryToSave.id,
            date: entryToSave.date,
            amount: entryToSave.amount,
            accountId: entryToSave.accountId,
            category: entryToSave.category || "",
            note: entryToSave.note || "",
            transactionRef: ref,
            sourceKind: "statement-row",
            at: now,
          });
          continue;
        } catch {
          // Fall back to clarification queue if validation/duplicate fails.
        }
      }

      if (enqueue({
        id: rowHashKey,
        sourceKind: "statement-row",
        status: "clarify",
        missingFields: missingFields.length ? missingFields : ["category"],
        reason: staged.possible
          ? "Possible transfer, card repayment, or near-duplicate found — please confirm type and details."
          : "New statement transaction needs category confirmation.",
        subject: `${stmt.meta.filename} · ${stmt.meta.subject}`,
        receivedAt: stmt.meta.receivedAt,
        date: staged.entry.date,
        type: staged.possible ? "" : staged.entry.type,
        amount: staged.entry.amount,
        accountId,
        category: mappedCategory,
        note: rawNote,
        transactionRef: ref,
        paymentMode: next.accounts.find(a => a.id === accountId)?.type === "credit" ? "Credit card" : "Bank transfer",
        gmailMessageId: stmt.meta.messageId,
        importRowKey: rowHashKey,
        importDocumentId: stmt.documentId,
        ...(vehicleMatch ? {vehicleId: vehicleMatch.vehicleId, vehicleClassification: vehicleMatch.classification} : {}),
        createdAt: now,
      })) queuedClarify++;
    }
    processed.add(attId);
  }

  // Phase 2: Direct Email Alerts (UPI, Bank, Card alerts)
  const recordedSet = new Set(recordedMessageFingerprints(next));
  for (const msg of params.messages) {
    const msgKey = `msg:${msg.id}`;
    if (processed.has(msgKey) || queueIds.has(msgKey)) {
      skippedExisting++;
      continue;
    }

    const sanitizedBody = msg.body.replace(/(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s+/g, " ").trim();
    const irrelevantReason = detectIrrelevantReason(sanitizedBody, msg.subject);
    if (irrelevantReason) {
      const isOtp = /OTP|verification/i.test(irrelevantReason);
      if (!isOtp) {
        if (enqueue({
          id: msgKey,
          sourceKind: "email-alert",
          status: "flagged",
          missingFields: [],
          reason: irrelevantReason,
          subject: msg.subject || "Gmail notice",
          receivedAt: msg.receivedAt,
          date: msg.receivedAt?.slice(0, 10) || params.asOf,
          type: "",
          amount: 0,
          accountId: "",
          category: "",
          note: extractAlertMerchant(sanitizedBody, msg.subject),
          transactionRef: extractTransactionReference(sanitizedBody),
          paymentMode: "Other",
          gmailMessageId: msg.id,
          snippet: sanitizedBody.slice(0, 160),
          createdAt: now,
        })) flaggedIrrelevant++;
      }
      processed.add(msgKey);
      continue;
    }

    const parsed = await mapTransactionMessage({body: sanitizedBody, receivedAt: msg.receivedAt});
    if (!parsed) {
      let fallbackRef = extractTransactionReference(sanitizedBody);
      let fallbackAlert: ReturnType<typeof parseFinancialAlert> | null = null;
      try { fallbackAlert = parseFinancialAlert(sanitizedBody); } catch { fallbackAlert = null; }
      let aiFallback: AiMailClassification | null = null;
      if (params.classifyWithAi) {
        try { aiFallback = await params.classifyWithAi({rawText: `${msg.subject || ""}\n${sanitizedBody}`, ledger: next}); } catch { aiFallback = null; }
      }
      if (aiFallback?.verdict === "irrelevant") {
        if (enqueue({
          id: msgKey,
          sourceKind: "email-alert",
          status: "flagged",
          missingFields: [],
          reason: aiFallback.reason || "Flagged by AI classifier as irrelevant or non-transactional.",
          subject: msg.subject || "Gmail notice",
          receivedAt: msg.receivedAt,
          date: msg.receivedAt?.slice(0, 10) || params.asOf,
          type: "",
          amount: 0,
          accountId: "",
          category: "",
          note: aiFallback.merchant || extractAlertMerchant(sanitizedBody, msg.subject),
          transactionRef: aiFallback.referenceId || fallbackRef,
          paymentMode: "Other",
          gmailMessageId: msg.id,
          snippet: sanitizedBody.slice(0, 160),
          createdAt: now,
        })) flaggedIrrelevant++;
        processed.add(msgKey);
        continue;
      }
      if (fallbackAlert && (fallbackAlert.amount || fallbackAlert.uncertainStatus || aiFallback)) {
        if (enqueue({
          id: msgKey,
          sourceKind: "email-alert",
          status: fallbackAlert.uncertainStatus ? "flagged" : "clarify",
          missingFields: fallbackAlert.uncertainStatus ? [] : [
            ...(!(aiFallback?.type || fallbackAlert.type) ? ["type" as const] : []),
            ...(!aiFallback?.accountId ? ["accountId" as const] : []),
            ...(!aiFallback?.category ? ["category" as const] : []),
            ...(!(Number(fallbackAlert.amount) > 0) ? ["amount" as const] : []),
          ],
          reason: fallbackAlert.uncertainStatus
            ? "Unsettled, reversed, or reminder notice (no ledger entry needed)."
            : aiFallback?.reason || "Could not identify debit/credit direction or unique amount automatically.",
          subject: msg.subject || "Gmail alert",
          receivedAt: msg.receivedAt,
          date: fallbackAlert.date || msg.receivedAt?.slice(0, 10) || params.asOf,
          type: (aiFallback?.type || fallbackAlert.type) as EntryKind | "",
          amount: Number(fallbackAlert.amount) || 0,
          accountId: aiFallback?.accountId || "",
          category: aiFallback?.category || "",
          note: aiFallback?.merchant || extractAlertMerchant(sanitizedBody, msg.subject),
          transactionRef: aiFallback?.referenceId || fallbackRef,
          paymentMode: "Other",
          gmailMessageId: msg.id,
          snippet: sanitizedBody.slice(0, 160),
          createdAt: now,
        })) {
          if (fallbackAlert.uncertainStatus) flaggedIrrelevant++;
          else queuedClarify++;
        }
      }
      processed.add(msgKey);
      continue;
    }

    if (recordedSet.has(parsed.fingerprint)) {
      processed.add(msgKey);
      skippedExisting++;
      continue;
    }

    const matchedAccount = resolveAccountForGmailItem(next, sanitizedBody, msg.subject, parsed);
    let accountId = matchedAccount?.id || "";
    let transactionRef = parsed.referenceId || extractTransactionReference(sanitizedBody);
    const merchantRaw = extractAlertMerchant(sanitizedBody, msg.subject);
    let note = canonicalMerchantName(merchantRaw, next) || merchantRaw;
    let effectiveType: EntryKind | "" = parsed.needsTypeReview ? "" : parsed.type;
    const amountNum = Number(parsed.amount);
    const date = parsed.date || params.asOf;

    if (hasRecordedTransactionRef(next, accountId, transactionRef)) {
      processed.add(msgKey);
      skippedExisting++;
      continue;
    }

    let category = effectiveType ? resolveCategoryForGmailItem(next, effectiveType, note, accountId) : "";
    const needsAiEnrichment = !effectiveType || !accountId || !category;
    if (needsAiEnrichment && params.classifyWithAi) {
      try {
        const ai = await params.classifyWithAi({rawText: `${msg.subject || ""}\n${sanitizedBody}`, ledger: next});
        if (ai?.verdict === "irrelevant") {
          processed.add(msgKey);
          if (enqueue({
            id: msgKey,
            sourceKind: "email-alert",
            status: "flagged",
            missingFields: [],
            reason: ai.reason || "Flagged by AI classifier as non-transactional or irrelevant.",
            subject: msg.subject || "Gmail notice",
            receivedAt: msg.receivedAt,
            date,
            type: "",
            amount: amountNum,
            accountId,
            category: "",
            note: ai.merchant || note,
            transactionRef: ai.referenceId || transactionRef,
            paymentMode: parsed.paymentMode,
            fingerprint: parsed.fingerprint,
            gmailMessageId: msg.id,
            snippet: sanitizedBody.slice(0, 160),
            createdAt: now,
          })) flaggedIrrelevant++;
          continue;
        }
        if (ai) {
          if (!effectiveType && ai.type) effectiveType = ai.type;
          if (!accountId && ai.accountId) accountId = ai.accountId;
          if (!category && ai.category) category = ai.category;
          if (ai.merchant && (!note || note === "Gmail transaction")) {
            note = canonicalMerchantName(ai.merchant, next) || ai.merchant;
          }
          if (!transactionRef && ai.referenceId) transactionRef = ai.referenceId;
        }
      } catch {
        // Degrade silently to local classification if Cloud AI is unavailable.
      }
    }
    const missingFields: MissingClarificationField[] = [];
    if (!effectiveType) missingFields.push("type");
    if (!accountId) missingFields.push("accountId");
    if (effectiveType && !category) missingFields.push("category");
    if (!date || date > params.asOf) missingFields.push("date");
    if (!(amountNum > 0)) missingFields.push("amount");

    if (autoPost && missingFields.length === 0) {
      const candidateEntry: Entry = {
        id: crypto.randomUUID(),
        date,
        type: effectiveType as EntryKind,
        amount: amountNum,
        accountId,
        toId: "",
        category,
        note,
        paymentMode: parsed.paymentMode,
        ...(transactionRef ? {transactionRef} : {}),
        importSource: "gmail-auto",
        gmailMessageId: msg.id,
      };
      if (duplicateEntry(next, candidateEntry, params.asOf)) {
        if (enqueue({
          id: msgKey,
          sourceKind: "email-alert",
          status: "flagged",
          missingFields: [],
          reason: "Matches an existing transaction (possible duplicate from another alert or statement).",
          subject: msg.subject || "Gmail alert",
          receivedAt: msg.receivedAt,
          date,
          type: effectiveType,
          amount: amountNum,
          accountId,
          category,
          note,
          transactionRef,
          paymentMode: parsed.paymentMode,
          fingerprint: parsed.fingerprint,
          gmailMessageId: msg.id,
          snippet: sanitizedBody.slice(0, 160),
          createdAt: now,
        })) flaggedIrrelevant++;
        processed.add(msgKey);
        continue;
      }
      try {
        const vehicleMatch = detectVehicleForText(next, `${msg.subject || ""} ${note} ${sanitizedBody}`);
        next = recordMessage(next, parsed.fingerprint, () => saveTransaction(next, candidateEntry, params.asOf));
        if (vehicleMatch && (candidateEntry.type === "expense" || candidateEntry.type === "refund")) {
          next = linkTransactionToVehicle(next, {
            transactionId: candidateEntry.id,
            vehicleId: vehicleMatch.vehicleId,
            classification: vehicleMatch.classification,
          });
        }
        processed.add(msgKey);
        recordedSet.add(parsed.fingerprint);
        autoPosted++;
        autoLog.unshift({
          id: msgKey,
          entryId: candidateEntry.id,
          date,
          amount: amountNum,
          accountId,
          category,
          note,
          transactionRef,
          sourceKind: "email-alert",
          at: now,
        });
        continue;
      } catch {
        // Fall through to clarification queue if saving failed.
      }
    }

    const reasonParts: string[] = [];
    if (missingFields.includes("accountId")) reasonParts.push("Select bank/card account");
    if (missingFields.includes("type")) reasonParts.push("Confirm transaction/transfer type");
    if (missingFields.includes("category")) reasonParts.push("Pick category");
    if (missingFields.includes("date")) reasonParts.push("Check date");
    const queuedVehicle = detectVehicleForText(next, `${msg.subject || ""} ${note} ${sanitizedBody}`);
    if (enqueue({
      id: msgKey,
      sourceKind: "email-alert",
      status: "clarify",
      missingFields: missingFields.length ? missingFields : ["category"],
      reason: reasonParts.join(" · ") || "Needs manual review",
      subject: msg.subject || "Gmail alert",
      receivedAt: msg.receivedAt,
      date,
      type: effectiveType,
      amount: amountNum,
      accountId,
      category,
      note,
      transactionRef,
      paymentMode: parsed.paymentMode,
      fingerprint: parsed.fingerprint,
      gmailMessageId: msg.id,
      ...(queuedVehicle ? {vehicleId: queuedVehicle.vehicleId, vehicleClassification: queuedVehicle.classification} : {}),
      snippet: sanitizedBody.slice(0, 160),
      createdAt: now,
    })) queuedClarify++;
    processed.add(msgKey);
  }

  next = {
    ...next,
    settings: {
      ...next.settings,
      gmailReviewQueue: queue.slice(0, 150),
      gmailAutoLog: autoLog.slice(0, 40),
      gmailProcessedIds: [...processed].slice(-400),
    },
  };

  return {ledger: next, autoPosted, queuedClarify, flaggedIrrelevant, skippedExisting};
}

export function resolveGmailQueueItem(params: {
  ledger: Ledger;
  itemId: string;
  action: "approve" | "dismiss" | "promote";
  asOf: string;
  input?: {
    type?: EntryKind;
    amount?: number;
    date?: string;
    accountId?: string;
    toId?: string;
    category?: string;
    note?: string;
    transactionRef?: string;
    paymentMode?: string;
    location?: PlaceLocation;
    vehicleId?: string;
    vehicleClassification?: string;
    rememberRule?: boolean;
  };
}): Ledger {
  const queue = gmailReviewQueue(params.ledger);
  const item = queue.find(entry => entry.id === params.itemId);
  if (!item) throw new Error("This Gmail queue item was already handled.");

  if (params.action === "promote") {
    return {
      ...params.ledger,
      settings: {
        ...params.ledger.settings,
        gmailReviewQueue: queue.map(q => q.id === item.id ? {...q, status: "clarify", missingFields: ["accountId", "type", "category"], reason: "Moved from flagged for manual entry."} : q),
      },
    };
  }

  const processed = new Set(gmailProcessedIds(params.ledger));
  processed.add(item.id);
  if (item.gmailMessageId) processed.add(`msg:${item.gmailMessageId}`);

  if (params.action === "dismiss") {
    return {
      ...params.ledger,
      settings: {
        ...params.ledger.settings,
        gmailReviewQueue: queue.filter(q => q.id !== item.id),
        gmailProcessedIds: [...processed].slice(-400),
      },
    };
  }

  const type = (params.input?.type || item.type) as EntryKind;
  const amount = params.input?.amount ?? item.amount;
  const date = params.input?.date || item.date || params.asOf;
  const accountId = params.input?.accountId ?? item.accountId;
  const toId = params.input?.toId ?? item.toId ?? "";
  const category = (type === "transfer" || type === "cardPayment") ? "" : (params.input?.category ?? item.category);
  const note = (params.input?.note ?? item.note).trim().slice(0, 1200);
  const transactionRef = (params.input?.transactionRef ?? item.transactionRef).trim().slice(0, 80);
  const paymentMode = params.input?.paymentMode || item.paymentMode || "Other";

  if (!type) throw new Error("Choose a transaction type.");
  if (!accountId) throw new Error("Choose an account.");
  if ((type === "transfer" || type === "cardPayment") && !toId) throw new Error("Choose the destination account.");

  const entry: Entry = {
    id: crypto.randomUUID(),
    type,
    amount,
    date,
    accountId,
    toId: (type === "transfer" || type === "cardPayment") ? toId : "",
    category,
    note,
    paymentMode,
    ...(params.input?.location ? {location: params.input.location} : {}),
    ...(transactionRef ? {transactionRef} : {}),
    ...(item.importRowKey ? {importRowKey: item.importRowKey} : {}),
    ...(item.importDocumentId ? {importDocumentId: item.importDocumentId} : {}),
    importSource: item.sourceKind === "statement-row" ? "gmail-statement-review" : "gmail-review",
    ...(item.gmailMessageId ? {gmailMessageId: item.gmailMessageId} : {}),
  };

  const vehicleId = (type === "expense" || type === "refund") ? (params.input?.vehicleId ?? item.vehicleId ?? "") : "";
  const vehicleClassification = params.input?.vehicleClassification ?? item.vehicleClassification ?? "Other";

  let next = item.fingerprint && !recordedMessageFingerprints(params.ledger).includes(item.fingerprint)
    ? recordMessage(params.ledger, item.fingerprint, () => saveTransaction(params.ledger, entry, params.asOf))
    : saveTransaction(params.ledger, entry, params.asOf);

  if (vehicleId) {
    next = linkTransactionToVehicle(next, {
      transactionId: entry.id,
      vehicleId,
      classification: vehicleClassification,
    });
  }

  if (params.input?.rememberRule && category && note) {
    next = withRuleLearned(next, accountId, note, type, category);
  }
  if (params.input?.rememberRule && vehicleId && note) {
    next = withVehicleRuleLearned(next, note, vehicleId, vehicleClassification);
  }

  const autoLog = [
    {
      id: item.id,
      entryId: entry.id,
      date: entry.date,
      amount: entry.amount,
      accountId: entry.accountId,
      category: entry.category || "",
      note: entry.note || "",
      transactionRef,
      sourceKind: item.sourceKind === "statement-row" ? "statement-row" as const : "email-alert" as const,
      at: new Date().toISOString(),
    },
    ...gmailAutoLog(next),
  ].slice(0, 40);

  return {
    ...next,
    settings: {
      ...next.settings,
      gmailReviewQueue: queue.filter(q => q.id !== item.id),
      gmailAutoLog: autoLog,
      gmailProcessedIds: [...processed].slice(-400),
    },
  };
}
