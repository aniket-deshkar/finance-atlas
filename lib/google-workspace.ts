import type {Auth} from "firebase/auth";
import {cloudConfigured} from "./cloud.ts";
import {isDesktop} from "./desktop.ts";
import {collectCalendarEvents} from "./ics.ts";
import {portfolio, unitsScale} from "./assets.ts";
import {cashMetrics, categoryActual, netWorthMetrics} from "./finance.ts";
import {field, monthLabel, row, type Ledger} from "./ledger.ts";

const apiKey = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_API_KEY;
const projectId = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT;
const origin = process.env.NEXT_PUBLIC_ATLAS_ORIGIN;
const siteName = origin && /^https:\/\/([a-z0-9-]+)\.(?:web\.app|firebaseapp\.com)$/.exec(origin)?.[1];
const authDomain = origin && siteName ? new URL(origin).hostname : undefined;

export const calendarScope = "https://www.googleapis.com/auth/calendar.app.created";
export const sheetsScope = "https://www.googleapis.com/auth/spreadsheets";
export const driveAppDataScope = "https://www.googleapis.com/auth/drive.appdata";
export const gmailReadonlyScope = "https://www.googleapis.com/auth/gmail.readonly";
export const preferredWorkspaceEmail = process.env.NEXT_PUBLIC_ATLAS_WORKSPACE_EMAIL || "";

type WorkspaceSession = {
  accessToken: string;
  email: string | null;
  scopes: Set<string>;
  expiresAt: number;
};

let workspaceAuthPromise: Promise<{client: Auth; firebase: typeof import("firebase/auth")}> | undefined;
let session: WorkspaceSession | null = null;

export function googleWorkspaceAvailable(): boolean {
  return cloudConfigured && !isDesktop() && Boolean(apiKey && projectId && authDomain);
}

export function googleWorkspaceStatus(): {email: string | null; scopes: string[]} | null {
  if (!session || session.expiresAt <= Date.now() + 30_000) return null;
  return {email: session.email, scopes: [...session.scopes]};
}

export function disconnectGoogleWorkspace(): void {
  session = null;
}

async function getWorkspaceAuth() {
  if (!googleWorkspaceAvailable()) {
    throw new Error("Google Workspace sync is available on the configured web origin.");
  }
  workspaceAuthPromise ??= Promise.all([import("firebase/app"), import("firebase/auth")]).then(([app, firebase]) => {
    const existing = app.getApps().find(item => item.name === "finance-atlas-workspace");
    const firebaseApp = existing ?? app.initializeApp({apiKey, authDomain, projectId}, "finance-atlas-workspace");
    const client = firebase.initializeAuth(firebaseApp, {
      persistence: firebase.inMemoryPersistence,
      popupRedirectResolver: firebase.browserPopupRedirectResolver,
    });
    return {client, firebase};
  }).catch(error => {
    workspaceAuthPromise = undefined;
    throw error;
  });
  return workspaceAuthPromise;
}

export async function authorizeGoogleWorkspace(requiredScopes: string[], signal?: AbortSignal, loginHint = preferredWorkspaceEmail): Promise<WorkspaceSession> {
  if (session && session.expiresAt > Date.now() + 60_000 && requiredScopes.every(scope => session!.scopes.has(scope))) {
    return session;
  }
  const {client, firebase} = await getWorkspaceAuth();
  signal?.throwIfAborted();
  const provider = new firebase.GoogleAuthProvider();
  const mergedScopes = new Set([...(session?.scopes ?? []), ...requiredScopes]);
  for (const scope of mergedScopes) provider.addScope(scope);
  provider.setCustomParameters({
    prompt: "select_account",
    ...(loginHint ? {login_hint: loginHint} : {}),
  });

  let result;
  try {
    result = await firebase.signInWithPopup(client, provider);
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Google authorization was cancelled.");
    }
    throw error;
  }
  signal?.throwIfAborted();
  const credential = firebase.GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error("Google did not grant an access token for Workspace APIs.");
  }
  session = {
    accessToken: credential.accessToken,
    email: result.user.email,
    scopes: mergedScopes,
    expiresAt: Date.now() + 50 * 60_000,
  };
  return session;
}

async function googleApiJson<T>(url: string, token: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {...init, headers, cache: "no-store", credentials: "omit", signal});
  if (response.status === 401) {
    session = null;
    throw new Error("Google Workspace token expired. Click again to authorize.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const msg = body?.error?.message || `Google API returned HTTP ${response.status}.`;
    throw new Error(msg);
  }
  return response.json() as Promise<T>;
}

export async function syncLedgerToGoogleCalendar(
  ledger: Ledger,
  asOf: string,
  options: {days?: number; hideAmounts?: boolean} = {},
  signal?: AbortSignal
): Promise<{email: string | null; calendarId: string; created: number; updated: number}> {
  const authSession = await authorizeGoogleWorkspace([calendarScope], signal);
  const events = collectCalendarEvents(ledger, asOf, options).slice(0, 60);
  const list = await googleApiJson<{items?: {id: string; summary?: string; accessRole?: string}[]}>(
    "https://www.googleapis.com/calendar/v3/users/me/calendarList",
    authSession.accessToken,
    {},
    signal
  );
  let calendarId = list.items?.find(item => item.summary === "Finance Atlas" && item.accessRole === "owner")?.id;
  if (!calendarId) {
    const createdCal = await googleApiJson<{id: string}>(
      "https://www.googleapis.com/calendar/v3/calendars",
      authSession.accessToken,
      {
        method: "POST",
        body: JSON.stringify({
          summary: "Finance Atlas",
          description: "Upcoming bills, EMIs, card dues, and renewal reminders synced from Finance Atlas.",
        }),
      },
      signal
    );
    calendarId = createdCal.id;
  }

  let created = 0;
  let updated = 0;
  const encodedCal = encodeURIComponent(calendarId);
  for (const item of events) {
    signal?.throwIfAborted();
    const iCalUID = `${item.uid}@finance-atlas.local`;
    const existing = await googleApiJson<{items?: {id: string}[]}>(
      `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events?iCalUID=${encodeURIComponent(iCalUID)}`,
      authSession.accessToken,
      {},
      signal
    );
    const body = JSON.stringify({
      summary: item.summary,
      description: item.description,
      start: {date: item.date},
      end: {date: item.endDate},
      iCalUID,
      reminders: {useDefault: false, overrides: [{method: "popup", minutes: 540}]},
    });
    const match = existing.items?.[0];
    if (match) {
      await googleApiJson(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events/${encodeURIComponent(match.id)}`,
        authSession.accessToken,
        {method: "PATCH", body},
        signal
      );
      updated++;
    } else {
      await googleApiJson(
        `https://www.googleapis.com/calendar/v3/calendars/${encodedCal}/events`,
        authSession.accessToken,
        {method: "POST", body},
        signal
      );
      created++;
    }
  }
  return {email: authSession.email, calendarId, created, updated};
}

export async function exportLedgerToGoogleSheet(
  ledger: Ledger,
  month: string,
  asOf: string,
  signal?: AbortSignal
): Promise<{email: string | null; spreadsheetId: string; spreadsheetUrl: string}> {
  const authSession = await authorizeGoogleWorkspace([sheetsScope], signal);
  const metrics = cashMetrics(ledger, month, asOf);
  const {worth} = netWorthMetrics(ledger, asOf);
  const holdings = portfolio(ledger, asOf);
  const accountLookup = new Map(ledger.accounts.map(acc => [acc.id, acc.name]));

  const summaryRows: (string | number)[][] = [
    ["Finance Atlas Report", monthLabel(month), `${metrics.start} to ${metrics.end}`],
    [],
    ["Metric", "Amount (INR)"],
    ["Income", metrics.income / 100],
    ["Spending", metrics.spending / 100],
    ["Net savings", metrics.savings / 100],
    ["Known net worth", worth / 100],
    ["Projected cash surplus", metrics.projectedCashSurplus / 100],
    [],
    ["Category", "Planned (INR)", "Actual (INR)", "Difference (INR)"],
    ...ledger.categories.expense.map((category, idx) => {
      const planned = Number(row(row(ledger.budgets[month]).expense)[category]) || 0;
      const actual = categoryActual(ledger, month, "expense", category, asOf) / 100;
      const r = idx + 11;
      return [category, planned, actual, `=B${r}-C${r}`];
    }),
  ];

  const txRows: (string | number)[][] = [
    ["Date", "Type", "Amount (INR)", "Account", "Destination", "Category", "Notes"],
    ...ledger.transactions.map(tx => [
      tx.date,
      tx.type,
      tx.amount / 100,
      accountLookup.get(tx.accountId) || "",
      tx.toId ? (accountLookup.get(tx.toId) || "") : "",
      tx.category || "",
      tx.note || "",
    ]),
  ];

  const portfolioRows: (string | number)[][] = [
    ["Instrument", "Kind", "Symbol / Ticker", "Units", "Cost Basis (INR)", "Live Price (GOOGLEFINANCE or Recorded)", "Market Value (INR)", "Unrealised P/L (INR)"],
    ...holdings.positions.map((pos, idx) => {
      const r = idx + 2;
      const symbol = field(pos.asset, "symbol").trim();
      const recordedPrice = pos.quote ? Number(field(pos.quote, "price")) / 100 : 0;
      const useGoogleFinance = /^(?:NSE|BOM|NASDAQ|NYSE|MUTF_IN):[A-Za-z0-9._-]+$/i.test(symbol);
      const priceFormula = useGoogleFinance
        ? `=IFERROR(GOOGLEFINANCE("${symbol}","price"),${recordedPrice})`
        : recordedPrice;
      return [
        field(pos.asset, "name"),
        field(pos.asset, "kind"),
        symbol,
        pos.quantity / unitsScale,
        pos.cost / 100,
        priceFormula,
        `=D${r}*F${r}`,
        `=G${r}-E${r}`,
      ];
    }),
  ];

  const created = await googleApiJson<{spreadsheetId: string; spreadsheetUrl: string}>(
    "https://sheets.googleapis.com/v4/spreadsheets",
    authSession.accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        properties: {title: `Finance Atlas · ${monthLabel(month)} (${asOf})`},
        sheets: [
          {properties: {title: "Summary"}},
          {properties: {title: "Transactions"}},
          {properties: {title: "Portfolio (GOOGLEFINANCE)"}},
        ],
      }),
    },
    signal
  );

  await googleApiJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values:batchUpdate`,
    authSession.accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: [
          {range: "Summary!A1", values: summaryRows},
          {range: "Transactions!A1", values: txRows},
          {range: "'Portfolio (GOOGLEFINANCE)'!A1", values: portfolioRows},
        ],
      }),
    },
    signal
  );

  return {email: authSession.email, spreadsheetId: created.spreadsheetId, spreadsheetUrl: created.spreadsheetUrl};
}

export type DriveBackupFile = {
  id: string;
  name: string;
  modifiedTime: string;
  size: string;
};

export async function uploadDriveBackup(
  name: string,
  content: string,
  signal?: AbortSignal
): Promise<{id: string; name: string; email: string | null}> {
  const authSession = await authorizeGoogleWorkspace([driveAppDataScope], signal);
  const boundary = "atlas-" + crypto.randomUUID();
  const metadata = JSON.stringify({name, parents: ["appDataFolder"], mimeType: "application/json"});
  const multipartBody =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  const result = await googleApiJson<{id: string; name: string}>(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name",
    authSession.accessToken,
    {
      method: "POST",
      headers: {"Content-Type": `multipart/related; boundary=${boundary}`},
      body: multipartBody,
    },
    signal
  );
  return {id: result.id, name: result.name, email: authSession.email};
}

export async function listDriveBackups(signal?: AbortSignal): Promise<{files: DriveBackupFile[]; email: string | null}> {
  const authSession = await authorizeGoogleWorkspace([driveAppDataScope], signal);
  const data = await googleApiJson<{files?: DriveBackupFile[]}>(
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=20",
    authSession.accessToken,
    {},
    signal
  );
  return {files: data.files ?? [], email: authSession.email};
}

export async function downloadDriveBackup(fileId: string, signal?: AbortSignal): Promise<string> {
  const authSession = await authorizeGoogleWorkspace([driveAppDataScope], signal);
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {Authorization: "Bearer " + authSession.accessToken},
      cache: "no-store",
      credentials: "omit",
      signal,
    }
  );
  if (!response.ok) throw new Error(`Could not download backup from Google Drive (HTTP ${response.status}).`);
  return response.text();
}

function decodeBase64UrlUtf8(data: string): string {
  const padded = data.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((data.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8", {fatal: false}).decode(bytes);
}

type GmailPart = {
  mimeType?: string;
  body?: {data?: string};
  parts?: GmailPart[];
};

export function extractGmailMessageText(payload?: GmailPart, snippet = ""): string {
  const collected: string[] = [];
  const walk = (part?: GmailPart) => {
    if (!part) return;
    if (part.body?.data && (!part.mimeType || part.mimeType === "text/plain" || part.mimeType === "text/html")) {
      const decoded = decodeBase64UrlUtf8(part.body.data);
      const cleaned = part.mimeType === "text/html"
        ? decoded.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
        : decoded;
      if (cleaned.trim()) collected.push(cleaned.trim());
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };
  walk(payload);
  return (collected[0] || snippet || "").trim();
}

export async function fetchGmailBankAlerts(
  signal?: AbortSignal
): Promise<{messages: {body: string; receivedAt?: string}[]; email: string | null}> {
  const authSession = await authorizeGoogleWorkspace([gmailReadonlyScope], signal);
  const query = '(debited OR credited OR "credit card" OR UPI OR transaction OR spent OR alert) newer_than:21d';
  const list = await googleApiJson<{messages?: {id: string}[]}>(
    `https://www.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=15`,
    authSession.accessToken,
    {},
    signal
  );
  const ids = (list.messages ?? []).slice(0, 15);
  const messages: {body: string; receivedAt?: string}[] = [];
  for (const item of ids) {
    signal?.throwIfAborted();
    const detail = await googleApiJson<{snippet?: string; internalDate?: string; payload?: GmailPart}>(
      `https://www.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=full`,
      authSession.accessToken,
      {},
      signal
    );
    const body = extractGmailMessageText(detail.payload, detail.snippet);
    if (!body) continue;
    const ms = Number(detail.internalDate);
    const receivedAt = Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
    messages.push({body, receivedAt});
  }
  return {messages, email: authSession.email};
}
