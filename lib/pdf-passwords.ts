import {field, row, rows, type Ledger} from "./ledger.ts";
import {readPdf} from "./documents.ts";

export type SavedPdfPassword = {
  id: string;
  label: string;
  password: string;
  accountId?: string;
  matchHint?: string;
};

export function savedPdfPasswords(ledger: Ledger): SavedPdfPassword[] {
  return rows(ledger.settings.pdfPasswords).flatMap(item => {
    const id = field(item, "id");
    const label = field(item, "label").trim();
    const password = field(item, "password");
    if (!id || !label || !password) return [];
    return [{
      id,
      label,
      password,
      ...(field(item, "accountId") ? {accountId: field(item, "accountId")} : {}),
      ...(field(item, "matchHint") ? {matchHint: field(item, "matchHint")} : {}),
    }];
  });
}

export function addSavedPdfPassword(ledger: Ledger, entry: Omit<SavedPdfPassword, "id">): Ledger {
  const label = entry.label.trim().slice(0, 80);
  const password = entry.password.trim().slice(0, 128);
  if (!label || !password) throw new Error("Enter a label and PDF password.");
  const existing = savedPdfPasswords(ledger);
  if (existing.length >= 30) throw new Error("Up to 30 saved PDF passwords are supported.");
  const nextItem: SavedPdfPassword = {
    id: crypto.randomUUID(),
    label,
    password,
    ...(entry.accountId?.trim() ? {accountId: entry.accountId.trim()} : {}),
    ...(entry.matchHint?.trim() ? {matchHint: entry.matchHint.trim().slice(0, 80)} : {}),
  };
  return {
    ...ledger,
    settings: {
      ...ledger.settings,
      pdfPasswords: [...existing, nextItem],
    },
  };
}

export function removeSavedPdfPassword(ledger: Ledger, id: string): Ledger {
  return {
    ...ledger,
    settings: {
      ...ledger.settings,
      pdfPasswords: savedPdfPasswords(ledger).filter(item => item.id !== id),
    },
  };
}

export function candidatePdfPasswords(
  ledger: Ledger,
  options: {accountId?: string; filename?: string; subject?: string} = {}
): string[] {
  const saved = savedPdfPasswords(ledger);
  if (!saved.length) return [];
  const corpus = `${options.filename || ""} ${options.subject || ""}`.toLowerCase();
  const scored = saved.map((entry, idx) => {
    let score = 0;
    if (options.accountId && entry.accountId === options.accountId) score += 100;
    if (entry.matchHint && corpus.includes(entry.matchHint.toLowerCase())) score += 50;
    if (entry.label && corpus.includes(entry.label.toLowerCase())) score += 20;
    return {entry, score, idx};
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return [...new Set(scored.map(s => s.entry.password))];
}

export async function unlockPdfWithSavedPasswords(
  bytes: ArrayBuffer,
  candidates: string[],
  manualPrompt?: (wrong: boolean) => Promise<string>,
  reader: typeof readPdf = readPdf
): Promise<{pages: string[]; autoUnlocked: boolean}> {
  let cursor = 0;
  let usedSaved = false;
  let hadSavedFailure = false;

  const pages = await reader(bytes.slice(0), wrong => {
    if (wrong && usedSaved) hadSavedFailure = true;
    if (cursor < candidates.length) {
      usedSaved = true;
      return Promise.resolve(candidates[cursor++]);
    }
    if (!manualPrompt) {
      return Promise.reject(new Error("PDF_PASSWORD_REQUIRED"));
    }
    return manualPrompt(wrong || hadSavedFailure);
  });

  return {pages, autoUnlocked: usedSaved && !hadSavedFailure};
}
