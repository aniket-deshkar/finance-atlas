import {cloudConfigured, cloudConnected} from "./cloud";
import {classifyScrubbedMailWithAi} from "./mail-classifier";
import {readPdf} from "./documents";
import {decodeStatementFile, detectStatementAccount} from "./files";
import {runGmailAutopilotOnLedger, type StatementImportInput} from "./gmail-autopilot";
import {downloadGmailAttachment, fetchGmailBankAlerts, googleWorkspaceStatus, type GmailAttachmentMeta} from "./google-workspace";
import {row, type Ledger} from "./ledger";
import {addSavedPdfPassword, candidatePdfPasswords, unlockPdfWithSavedPasswords} from "./pdf-passwords";
import {commitDeviceUpdate, preference} from "./vault";
import {documentDigest, prepareDocument, statementText} from "../app/document-index";

const lastAutoSyncPref = "last-gmail-autosync-at";
const hourlyMs = 3_600_000;

export async function processSingleGmailAttachment(params: {
  meta: GmailAttachmentMeta;
  ledger: Ledger;
  asOf: string;
  scope: string;
  vaultKey: CryptoKey;
  manualPassword?: string;
  savePassword?: boolean;
  accountIdOverride?: string;
  signal?: AbortSignal;
}): Promise<{ledger: Ledger; input: StatementImportInput}> {
  const file = await downloadGmailAttachment(params.meta, params.signal);
  const bytes = await file.arrayBuffer();
  const digest = await documentDigest(bytes);
  const isPdf = /\.pdf$/i.test(file.name);

  let nextLedger = params.ledger;
  const savedCandidates = candidatePdfPasswords(nextLedger, {
    accountId: params.accountIdOverride,
    filename: file.name,
    subject: params.meta.subject,
  });
  const candidates = params.manualPassword
    ? [params.manualPassword, ...savedCandidates]
    : savedCandidates;

  let pages: string[];
  try {
    pages = isPdf
      ? (await unlockPdfWithSavedPasswords(bytes, candidates, undefined, readPdf)).pages
      : [decodeStatementFile(bytes)];
  } catch (err) {
    if (err instanceof Error && err.message === "PDF_PASSWORD_REQUIRED") {
      return {
        ledger: nextLedger,
        input: {
          meta: params.meta,
          documentId: digest,
          locked: true,
          detectedAccountId: params.accountIdOverride,
        },
      };
    }
    throw err;
  }

  if (isPdf && params.manualPassword && params.savePassword) {
    try {
      nextLedger = addSavedPdfPassword(nextLedger, {
        label: params.meta.filename.replace(/\.pdf$/i, "").slice(0, 80),
        password: params.manualPassword,
        accountId: params.accountIdOverride,
        matchHint: file.name.split(/[^A-Za-z0-9]+/).find(t => t.length >= 4) || "",
      });
    } catch {
      // Ignore duplicate/cap error on optional password save.
    }
  }

  const combinedText = isPdf ? pages.join("\n") : pages[0];
  const detected = params.accountIdOverride
    ? {accountId: params.accountIdOverride}
    : detectStatementAccount(file.name, combinedText, nextLedger);
  const accountId = detected?.accountId || "";

  const docRecord = {
    id: digest,
    name: file.name,
    kind: "Statement" as const,
    pages,
    date: params.asOf,
    accountId,
  };
  const csvText = statementText(docRecord);

  try {
    const prepared = await prepareDocument(params.scope, params.vaultKey, docRecord, bytes, false);
    await commitDeviceUpdate(prepared.update);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("atlas-documents-changed"));
  } catch {
    // Document may already exist with different account assignment; still allow statement row reconciliation.
  }

  return {
    ledger: nextLedger,
    input: {
      meta: params.meta,
      csvText,
      documentId: digest,
      detectedAccountId: accountId,
    },
  };
}

export async function syncGmailAutopilot(params: {
  ledger: Ledger;
  asOf: string;
  scope: string;
  vaultKey: CryptoKey;
  save: (update: (current: Ledger) => Ledger) => Promise<boolean>;
  force?: boolean;
  signal?: AbortSignal;
}): Promise<{
  skippedCooldown: boolean;
  email: string | null;
  autoPosted: number;
  queuedClarify: number;
  flaggedIrrelevant: number;
  skippedExisting: number;
} | null> {
  const cfg = row(params.ledger.settings.integrations);
  if (cfg.gmailSync === false) return null;
  if (!params.force) {
    if (cfg.autoGmailSync === false || !googleWorkspaceStatus()) return null;
    const lastAt = Number(await preference<number | string>(lastAutoSyncPref)) || 0;
    if (Date.now() - lastAt < hourlyMs) {
      return {skippedCooldown: true, email: googleWorkspaceStatus()?.email ?? null, autoPosted: 0, queuedClarify: 0, flaggedIrrelevant: 0, skippedExisting: 0};
    }
  }

  const fetched = await fetchGmailBankAlerts(params.signal ?? AbortSignal.timeout(45_000));
  await preference(lastAutoSyncPref, Date.now());

  const statements: StatementImportInput[] = [];
  let workingLedger = params.ledger;

  for (const att of fetched.attachments.slice(0, 8)) {
    try {
      const processed = await processSingleGmailAttachment({
        meta: att,
        ledger: workingLedger,
        asOf: params.asOf,
        scope: params.scope,
        vaultKey: params.vaultKey,
        signal: params.signal,
      });
      workingLedger = processed.ledger;
      statements.push(processed.input);
    } catch {
      // Skip individual corrupted attachment cleanly so remaining emails/statements still sync.
    }
  }

  const autoPost = cfg.autoPostGmail !== false;
  const aiFallback = cfg.aiMailFallback === true && cloudConfigured && cloudConnected();
  const outcome = await runGmailAutopilotOnLedger({
    ledger: workingLedger,
    asOf: params.asOf,
    messages: fetched.messages,
    statements,
    autoPost,
    ...(aiFallback ? {
      classifyWithAi: ({rawText, ledger: cur}) => classifyScrubbedMailWithAi({
        rawText,
        ledger: cur,
        signal: params.signal,
      }),
    } : {}),
  });

  const pdfChanged = JSON.stringify(workingLedger.settings.pdfPasswords) !== JSON.stringify(params.ledger.settings.pdfPasswords);
  if (pdfChanged || outcome.autoPosted > 0 || outcome.queuedClarify > 0 || outcome.flaggedIrrelevant > 0 ||
      JSON.stringify(outcome.ledger.settings.gmailProcessedIds) !== JSON.stringify(params.ledger.settings.gmailProcessedIds)) {
    await params.save(() => outcome.ledger);
  }

  return {
    skippedCooldown: false,
    email: fetched.email,
    autoPosted: outcome.autoPosted,
    queuedClarify: outcome.queuedClarify,
    flaggedIrrelevant: outcome.flaggedIrrelevant,
    skippedExisting: outcome.skippedExisting,
  };
}
