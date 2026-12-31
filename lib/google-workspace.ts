import type {Auth} from "firebase/auth";
import {cloudConfigured} from "./cloud.ts";
import {isDesktop} from "./desktop.ts";
import {collectCalendarEvents} from "./ics.ts";
import {portfolio, unitsScale, vehicleAnalytics, workspaceRows} from "./assets.ts";
import {cardUsage, cashMetrics, categoryActual, debtRows, loans, netWorthMetrics, schedule} from "./finance.ts";
import {ledgerDoctorReport} from "./intelligence.ts";
import {field, minor, monthLabel, row, rows, type Ledger} from "./ledger.ts";

const apiKey = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_API_KEY;
const projectId = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT;
const origin = process.env.NEXT_PUBLIC_ATLAS_ORIGIN;
const siteName = origin && /^https:\/\/([a-z0-9-]+)\.(?:web\.app|firebaseapp\.com)$/.exec(origin)?.[1];
const authDomain = origin && siteName ? new URL(origin).hostname : undefined;

export const calendarScope = "https://www.googleapis.com/auth/calendar.app.created";
export const sheetsScope = "https://www.googleapis.com/auth/spreadsheets";
export const driveAppDataScope = "https://www.googleapis.com/auth/drive.appdata";
export const driveFileScope = "https://www.googleapis.com/auth/drive.file";
export const tasksScope = "https://www.googleapis.com/auth/tasks";
export const docsScope = "https://www.googleapis.com/auth/documents";
export const gmailReadonlyScope = "https://www.googleapis.com/auth/gmail.readonly";
export const contactsReadonlyScope = "https://www.googleapis.com/auth/contacts.readonly";
export const preferredWorkspaceEmail = process.env.NEXT_PUBLIC_ATLAS_WORKSPACE_EMAIL || "";
export const workspacePickerApiKey = process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY || "";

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
  options: {days?: number; hideAmounts?: boolean; reminderOffsetsDays?: number[]} = {},
  signal?: AbortSignal
): Promise<{email: string | null; calendarId: string; created: number; updated: number}> {
  const authSession = await authorizeGoogleWorkspace([calendarScope], signal);
  const events = collectCalendarEvents(ledger, asOf, options).slice(0, 60);
  const configuredOffsets = options.reminderOffsetsDays ?? (Array.isArray(row(ledger.settings.integrations).calendarReminderOffsets)
    ? (row(ledger.settings.integrations).calendarReminderOffsets as unknown[]).map(Number)
    : [0]);
  const offsets = [...new Set(configuredOffsets.filter(n => Number.isInteger(n) && n >= 0 && n <= 30))].sort((a, b) => a - b).slice(0, 5);
  const overrides = (offsets.length ? offsets : [0]).map(days => ({
    method: "popup" as const,
    minutes: days === 0 ? 0 : days * 1440,
  }));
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
      reminders: {useDefault: false, overrides},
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

  const loanRows: (string | number)[][] = [
    ["Plan", "Kind", "Category", "EMI (INR)", "Financed (INR)", "Installments", "Remaining EMIs", "First Due", "Payment Account"],
    ...loans(ledger).map(loan => {
      const remaining = schedule(ledger, loan, asOf).filter(item => !item.recorded).length;
      const acctName = accountLookup.get(loan.kind === "credit" ? (loan.cardId || "") : (loan.bankId || "")) || "";
      return [
        loan.title,
        loan.kind === "credit" ? "Credit card EMI" : "Bank / direct loan",
        loan.category || "",
        loan.emi,
        loan.financed,
        loan.installments,
        remaining,
        loan.firstDue,
        acctName,
      ];
    }),
  ];

  const cardRows: (string | number)[][] = [
    ["Credit Card", "Credit Limit (INR)", "Current Owed (INR)", "EMI Reserved (INR)", "Total Used (INR)", "Available (INR)", "Utilization %", "Statement Day", "Due Day"],
    ...ledger.accounts.filter(acc => acc.type === "credit").map((card, idx) => {
      const usage = cardUsage(ledger, card, asOf);
      const r = idx + 2;
      return [
        card.name,
        usage.limit / 100,
        usage.owed / 100,
        usage.reserved / 100,
        usage.used / 100,
        usage.available / 100,
        usage.limit > 0 ? `=IF(B${r}>0,ROUND(E${r}/B${r}*100,1),0)` : 0,
        Number(card.statementDay) || "",
        Number(card.dueDay) || "",
      ];
    }),
  ];

  const vehicles = workspaceRows(ledger, "vehicles");
  const vehicleRows: (string | number)[][] = [
    ["Vehicle", "Type", "Fuel", "Plate No", "Odometer km", "Period Cost (INR)", "Lifetime TCO (INR)", "Avg Efficiency", "Running Cost (INR/km)", "Service Date", "Insurance Renewal", "PUC Expiry", "RC Renewal"],
    ...vehicles.map(v => {
      const stats = vehicleAnalytics(ledger, field(v, "id"), metrics.start, metrics.end, asOf);
      return [
        field(v, "name"),
        field(v, "kind") || "Vehicle",
        field(v, "fuelType") || "",
        field(v, "registrationNumber") || "",
        Number(v.odometer) || 0,
        stats.periodCost / 100,
        stats.tco / 100,
        stats.avgEfficiency !== null ? `${stats.avgEfficiency} ${stats.fuelUnit}` : "",
        stats.runningCostPerKmMinor !== null ? stats.runningCostPerKmMinor / 100 : "",
        field(v, "service") || "",
        field(v, "insurance") || "",
        field(v, "puc") || "",
        field(v, "registration") || "",
      ];
    }),
  ];

  const sheetDefs = [
    {properties: {title: "Summary"}},
    {properties: {title: "Transactions"}},
    {properties: {title: "Portfolio (GOOGLEFINANCE)"}},
    {properties: {title: "Loans & EMIs"}},
    {properties: {title: "Credit Cards"}},
    ...(vehicles.length ? [{properties: {title: "Vehicles & TCO"}}] : []),
  ];

  const created = await googleApiJson<{spreadsheetId: string; spreadsheetUrl: string}>(
    "https://sheets.googleapis.com/v4/spreadsheets",
    authSession.accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        properties: {title: `Finance Atlas · ${monthLabel(month)} (${asOf})`},
        sheets: sheetDefs,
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
          {range: "'Loans & EMIs'!A1", values: loanRows},
          {range: "'Credit Cards'!A1", values: cardRows},
          ...(vehicles.length ? [{range: "'Vehicles & TCO'!A1", values: vehicleRows}] : []),
        ],
      }),
    },
    signal
  );

  return {email: authSession.email, spreadsheetId: created.spreadsheetId, spreadsheetUrl: created.spreadsheetUrl};
}

export type DriveBackupLocation = "appdata" | "folder";

export type DriveBackupFile = {
  id: string;
  name: string;
  modifiedTime: string;
  size: string;
};

const driveBackupFolderName = "Finance Atlas Backups";

function resolveDriveCall(
  optionsOrSignal?: AbortSignal | {location?: DriveBackupLocation},
  signalArg?: AbortSignal
): {location: DriveBackupLocation; signal?: AbortSignal} {
  if (optionsOrSignal && typeof (optionsOrSignal as AbortSignal).aborted === "boolean") {
    return {location: "appdata", signal: optionsOrSignal as AbortSignal};
  }
  const opts = (optionsOrSignal as {location?: DriveBackupLocation} | undefined) ?? {};
  return {location: opts.location === "folder" ? "folder" : "appdata", signal: signalArg};
}

async function findDriveBackupFolder(token: string, createIfMissing: boolean, signal?: AbortSignal): Promise<string | null> {
  const q = `name='${driveBackupFolderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const existing = await googleApiJson<{files?: {id: string}[]}>(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`,
    token,
    {},
    signal
  );
  if (existing.files?.[0]?.id) return existing.files[0].id;
  if (!createIfMissing) return null;
  const created = await googleApiJson<{id: string}>(
    "https://www.googleapis.com/drive/v3/files?fields=id",
    token,
    {
      method: "POST",
      body: JSON.stringify({name: driveBackupFolderName, mimeType: "application/vnd.google-apps.folder"}),
    },
    signal
  );
  return created.id;
}

export async function uploadDriveBackup(
  name: string,
  content: string,
  optionsOrSignal?: AbortSignal | {location?: DriveBackupLocation},
  signalArg?: AbortSignal
): Promise<{id: string; name: string; location: DriveBackupLocation; email: string | null}> {
  const {location, signal} = resolveDriveCall(optionsOrSignal, signalArg);
  const scope = location === "folder" ? driveFileScope : driveAppDataScope;
  const authSession = await authorizeGoogleWorkspace([scope], signal);
  const parentId = location === "folder" ? await findDriveBackupFolder(authSession.accessToken, true, signal) : "appDataFolder";
  const boundary = "atlas-" + crypto.randomUUID();
  const metadata = JSON.stringify({name, parents: parentId ? [parentId] : [], mimeType: "application/json"});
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
  return {id: result.id, name: result.name, location, email: authSession.email};
}

export async function listDriveBackups(
  optionsOrSignal?: AbortSignal | {location?: DriveBackupLocation},
  signalArg?: AbortSignal
): Promise<{files: DriveBackupFile[]; location: DriveBackupLocation; email: string | null}> {
  const {location, signal} = resolveDriveCall(optionsOrSignal, signalArg);
  const scope = location === "folder" ? driveFileScope : driveAppDataScope;
  const authSession = await authorizeGoogleWorkspace([scope], signal);
  if (location === "folder") {
    const folderId = await findDriveBackupFolder(authSession.accessToken, false, signal);
    if (!folderId) return {files: [], location, email: authSession.email};
    const q = `'${folderId}' in parents and trashed=false`;
    const data = await googleApiJson<{files?: DriveBackupFile[]}>(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=20`,
      authSession.accessToken,
      {},
      signal
    );
    return {files: data.files ?? [], location, email: authSession.email};
  }
  const data = await googleApiJson<{files?: DriveBackupFile[]}>(
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime%20desc&pageSize=20",
    authSession.accessToken,
    {},
    signal
  );
  return {files: data.files ?? [], location, email: authSession.email};
}

export async function downloadDriveBackup(
  fileId: string,
  optionsOrSignal?: AbortSignal | {location?: DriveBackupLocation},
  signalArg?: AbortSignal
): Promise<string> {
  const {location, signal} = resolveDriveCall(optionsOrSignal, signalArg);
  const scope = location === "folder" ? driveFileScope : driveAppDataScope;
  const authSession = await authorizeGoogleWorkspace([scope], signal);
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

type GapiGlobal = {
  load: (api: string, opts: {callback: () => void; onerror?: () => void}) => void;
};

type GooglePickerGlobal = {
  picker: {
    PickerBuilder: new () => {
      addView: (view: unknown) => unknown;
      setOAuthToken: (token: string) => unknown;
      setDeveloperKey: (key: string) => unknown;
      setTitle: (title: string) => unknown;
      setCallback: (cb: (data: {action?: string; docs?: {id: string; name: string}[]}) => void) => unknown;
      build: () => {setVisible: (visible: boolean) => void};
    };
    DocsView: new (viewId?: unknown) => {
      setIncludeFolders: (flag: boolean) => unknown;
    };
    ViewId: {DOCS: unknown};
    Action: {PICKED: string; CANCEL: string};
  };
};

let gapiLoader: Promise<void> | null = null;
async function ensureGooglePickerLoaded(): Promise<GooglePickerGlobal> {
  const w = window as unknown as {gapi?: GapiGlobal; google?: GooglePickerGlobal};
  if (w.google?.picker) return w.google;
  if (!gapiLoader) {
    gapiLoader = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[src="https://apis.google.com/js/api.js"]');
      const onLoaded = () => {
        const gapi = (window as unknown as {gapi?: GapiGlobal}).gapi;
        if (!gapi) {reject(new Error("Google Picker API did not initialize."));return;}
        gapi.load("picker", {
          callback: () => resolve(),
          onerror: () => reject(new Error("Could not load Google Picker.")),
        });
      };
      if (existing && (window as unknown as {gapi?: GapiGlobal}).gapi) {onLoaded();return;}
      const script = existing || document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.async = true;
      script.onload = onLoaded;
      script.onerror = () => reject(new Error("Could not load https://apis.google.com/js/api.js."));
      if (!existing) document.head.appendChild(script);
    }).catch(error => {gapiLoader = null;throw error;});
  }
  await gapiLoader;
  const loaded = (window as unknown as {google?: GooglePickerGlobal}).google;
  if (!loaded?.picker) throw new Error("Google Picker is unavailable in this browser.");
  return loaded;
}

export async function openGoogleDrivePicker(
  signal?: AbortSignal
): Promise<{id: string; name: string; content: string; email: string | null} | null> {
  if (typeof window === "undefined") throw new Error("Google Drive Picker is only available in the browser.");
  const authSession = await authorizeGoogleWorkspace([driveFileScope], signal);
  const google = await ensureGooglePickerLoaded();
  const picked = await new Promise<{id: string; name: string} | null>((resolve, reject) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS);
    view.setIncludeFolders(true);
    const builder = new google.picker.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(authSession.accessToken);
    const devKey = workspacePickerApiKey || apiKey || "";
    if (devKey) builder.setDeveloperKey(devKey);
    builder.setTitle("Choose a Finance Atlas encrypted backup (.atlasenc / .atlasdevice)");
    builder.setCallback(data => {
      if (data.action === google.picker.Action.PICKED) {
        const file = data.docs?.[0];
        resolve(file ? {id: file.id, name: file.name} : null);
      } else if (data.action === google.picker.Action.CANCEL) {
        resolve(null);
      }
    });
    try {
      builder.build().setVisible(true);
    } catch (error) {
      reject(error instanceof Error ? error : new Error("Could not open Google Drive Picker."));
    }
  });
  if (!picked) return null;
  const content = await downloadDriveBackup(picked.id, {location: "folder"}, signal);
  return {...picked, content, email: authSession.email};
}

function decodeBase64UrlBytes(data: string): Uint8Array {
  const padded = data.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((data.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeBase64UrlUtf8(data: string): string {
  return new TextDecoder("utf-8", {fatal: false}).decode(decodeBase64UrlBytes(data));
}

type GmailPart = {
  filename?: string;
  mimeType?: string;
  body?: {data?: string; attachmentId?: string; size?: number};
  parts?: GmailPart[];
};

export type GmailAttachmentMeta = {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
  subject: string;
  receivedAt?: string;
};

export function extractGmailAttachments(
  payload: GmailPart | undefined,
  meta: {messageId: string; subject?: string; receivedAt?: string}
): GmailAttachmentMeta[] {
  const found: GmailAttachmentMeta[] = [];
  const walk = (part?: GmailPart) => {
    if (!part) return;
    const filename = (part.filename || "").trim();
    const attachmentId = part.body?.attachmentId;
    const size = Number(part.body?.size ?? 0);
    if (filename && attachmentId && /\.(pdf|csv|tsv|txt)$/i.test(filename) && size <= 12_000_000) {
      found.push({
        messageId: meta.messageId,
        attachmentId,
        filename,
        mimeType: part.mimeType || "application/octet-stream",
        size,
        subject: meta.subject || filename,
        receivedAt: meta.receivedAt,
      });
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };
  walk(payload);
  return found;
}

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

export type GmailAlertMessage = {
  id: string;
  subject: string;
  body: string;
  receivedAt?: string;
};

export async function fetchGmailBankAlerts(
  signal?: AbortSignal
): Promise<{messages: GmailAlertMessage[]; attachments: GmailAttachmentMeta[]; email: string | null}> {
  const authSession = await authorizeGoogleWorkspace([gmailReadonlyScope], signal);
  const query = '(debited OR credited OR "credit card" OR UPI OR transaction OR spent OR alert OR statement OR "e-statement") newer_than:45d';
  const list = await googleApiJson<{messages?: {id: string}[]}>(
    `https://www.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=25`,
    authSession.accessToken,
    {},
    signal
  );
  const ids = (list.messages ?? []).slice(0, 25);
  const messages: GmailAlertMessage[] = [];
  const attachments: GmailAttachmentMeta[] = [];
  for (const item of ids) {
    signal?.throwIfAborted();
    const detail = await googleApiJson<{
      snippet?: string;
      internalDate?: string;
      payload?: GmailPart & {headers?: {name?: string; value?: string}[]};
    }>(
      `https://www.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=full`,
      authSession.accessToken,
      {},
      signal
    );
    const ms = Number(detail.internalDate);
    const receivedAt = Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
    const subject = detail.payload?.headers?.find(h => h.name?.toLowerCase() === "subject")?.value || "";
    const body = extractGmailMessageText(detail.payload, detail.snippet);
    if (body) messages.push({id: item.id, subject, body, receivedAt});
    attachments.push(...extractGmailAttachments(detail.payload, {messageId: item.id, subject, receivedAt}));
  }
  return {messages, attachments, email: authSession.email};
}

export async function downloadGmailAttachment(
  item: Pick<GmailAttachmentMeta, "messageId" | "attachmentId" | "filename" | "mimeType">,
  signal?: AbortSignal
): Promise<File> {
  const authSession = await authorizeGoogleWorkspace([gmailReadonlyScope], signal);
  const payload = await googleApiJson<{data?: string}>(
    `https://www.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.messageId)}/attachments/${encodeURIComponent(item.attachmentId)}`,
    authSession.accessToken,
    {},
    signal
  );
  if (!payload.data) throw new Error("Gmail attachment returned empty content.");
  const bytes = decodeBase64UrlBytes(payload.data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], item.filename, {type: item.mimeType || "application/octet-stream"});
}

export async function syncFollowupsToGoogleTasks(
  ledger: Ledger,
  asOf: string,
  options: {hideAmounts?: boolean} = {},
  signal?: AbortSignal
): Promise<{email: string | null; taskListId: string; created: number; updated: number}> {
  const authSession = await authorizeGoogleWorkspace([tasksScope], signal);
  const lists = await googleApiJson<{items?: {id: string; title?: string}[]}>(
    "https://tasks.googleapis.com/tasks/v1/users/@me/lists",
    authSession.accessToken,
    {},
    signal
  );
  let taskListId = lists.items?.find(list => list.title === "Finance Atlas")?.id;
  if (!taskListId) {
    const createdList = await googleApiJson<{id: string}>(
      "https://tasks.googleapis.com/tasks/v1/users/@me/lists",
      authSession.accessToken,
      {method: "POST", body: JSON.stringify({title: "Finance Atlas"})},
      signal
    );
    taskListId = createdList.id;
  }

  const existing = await googleApiJson<{items?: {id: string; title?: string; due?: string; notes?: string}[]}>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?showCompleted=false&maxResults=100`,
    authSession.accessToken,
    {},
    signal
  );
  const byTitle = new Map((existing.items ?? []).map(t => [(t.title || "").trim(), t]));

  const desired: {title: string; due: string; notes: string}[] = collectCalendarEvents(ledger, asOf, {
    days: 30,
    hideAmounts: options.hideAmounts,
  }).slice(0, 40).map(item => ({
    title: item.summary,
    due: `${item.date}T09:00:00.000Z`,
    notes: item.description,
  }));

  for (const issue of ledgerDoctorReport(ledger, asOf).filter(i => i.severity === "warning").slice(0, 10)) {
    desired.push({
      title: `Review: ${issue.title}`,
      due: `${asOf}T09:00:00.000Z`,
      notes: `${issue.detail}\nSynced from Finance Atlas (${issue.view})`,
    });
  }

  let created = 0;
  let updated = 0;
  for (const task of desired) {
    signal?.throwIfAborted();
    const match = byTitle.get(task.title.trim());
    if (match) {
      if ((match.due || "").slice(0, 10) !== task.due.slice(0, 10) || (match.notes || "") !== task.notes) {
        await googleApiJson(
          `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(match.id)}`,
          authSession.accessToken,
          {method: "PATCH", body: JSON.stringify({id: match.id, ...task})},
          signal
        );
        updated++;
      }
    } else {
      await googleApiJson(
        `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
        authSession.accessToken,
        {method: "POST", body: JSON.stringify(task)},
        signal
      );
      created++;
    }
  }
  return {email: authSession.email, taskListId, created, updated};
}

export async function exportReportToGoogleDoc(
  ledger: Ledger,
  month: string,
  asOf: string,
  signal?: AbortSignal
): Promise<{email: string | null; documentId: string; documentUrl: string}> {
  const authSession = await authorizeGoogleWorkspace([docsScope], signal);
  const metrics = cashMetrics(ledger, month, asOf);
  const {worth} = netWorthMetrics(ledger, asOf);
  const topCategories = ledger.categories.expense
    .map(category => ({
      category,
      planned: Number(row(row(ledger.budgets[month]).expense)[category]) || 0,
      actual: categoryActual(ledger, month, "expense", category, asOf) / 100,
    }))
    .filter(item => item.actual > 0 || item.planned > 0)
    .sort((a, b) => b.actual - a.actual)
    .slice(0, 12);
  const debts = debtRows(ledger, asOf).slice(0, 12);
  const goals = rows(ledger.goals).slice(0, 10);
  const issues = ledgerDoctorReport(ledger, asOf).slice(0, 10);
  const fmt = (inr: number) => "INR " + inr.toLocaleString("en-IN", {minimumFractionDigits: 2, maximumFractionDigits: 2});

  const sections: {heading?: string; lines: string[]}[] = [
    {
      heading: `Finance Atlas · Monthly Health & Tax Summary (${monthLabel(month)})`,
      lines: [
        `Period covered: ${metrics.start} to ${metrics.end} (as of ${asOf})`,
        `Income: ${fmt(metrics.income / 100)}`,
        `Spending: ${fmt(metrics.spending / 100)}`,
        `Net savings: ${fmt(metrics.savings / 100)}`,
        `Projected cash surplus: ${fmt(metrics.projectedCashSurplus / 100)}`,
        `Known net worth: ${fmt(worth / 100)}`,
      ],
    },
    {
      heading: "Category Budget vs Actuals",
      lines: topCategories.length
        ? topCategories.map(c => `- ${c.category}: Actual ${fmt(c.actual)} / Budget ${fmt(c.planned)}`)
        : ["No category spending or budget entries recorded for this period."],
    },
    {
      heading: "Credit Cards & Loans",
      lines: debts.length
        ? debts.map(d => `- ${field(d, "name")} (${field(d, "source")}): ${typeof d.balance === "number" ? fmt(Number(d.balance) / 100) : "Balance unconfirmed"}`)
        : ["No active credit cards or loan balances."],
    },
    ...(workspaceRows(ledger, "vehicles").length ? [{
      heading: "Vehicles & Ownership Costs",
      lines: workspaceRows(ledger, "vehicles").map(v => {
        const stats = vehicleAnalytics(ledger, field(v, "id"), metrics.start, metrics.end, asOf);
        const eff = stats.avgEfficiency !== null ? ` · Avg ${stats.avgEfficiency} ${stats.fuelUnit}` : "";
        const cpk = stats.runningCostPerKmMinor !== null ? ` · ${fmt(stats.runningCostPerKmMinor / 100)}/km` : "";
        return `- ${field(v, "name")}: Period ${fmt(stats.periodCost / 100)}, Lifetime TCO ${fmt(stats.tco / 100)}${eff}${cpk}`;
      }),
    }] : []),
    {
      heading: "Savings Goals",
      lines: goals.length
        ? goals.map(g => `- ${field(g, "name")}: ${fmt(minor(Number(g.saved) || 0) / 100)} of ${fmt(minor(Number(g.target) || 0) / 100)}`)
        : ["No savings goals recorded."],
    },
    {
      heading: "Ledger Doctor Checks",
      lines: issues.length
        ? issues.map(i => `- [${i.severity.toUpperCase()}] ${i.title}: ${i.detail}`)
        : ["No consistency or stale-reconciliation issues detected."],
    },
  ];

  const created = await googleApiJson<{documentId: string}>(
    "https://docs.googleapis.com/v1/documents",
    authSession.accessToken,
    {
      method: "POST",
      body: JSON.stringify({title: `Finance Atlas Report · ${monthLabel(month)} (${asOf})`}),
    },
    signal
  );

  let cursor = 1;
  const requests: Record<string, unknown>[] = [];
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (section.heading) {
      const text = `${section.heading}\n`;
      requests.push({insertText: {location: {index: cursor}, text}});
      requests.push({
        updateParagraphStyle: {
          range: {startIndex: cursor, endIndex: cursor + text.length - 1},
          paragraphStyle: {namedStyleType: i === 0 ? "HEADING_1" : "HEADING_2"},
          fields: "namedStyleType",
        },
      });
      cursor += text.length;
    }
    const bodyText = section.lines.join("\n") + "\n\n";
    requests.push({insertText: {location: {index: cursor}, text: bodyText}});
    cursor += bodyText.length;
  }

  await googleApiJson(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(created.documentId)}:batchUpdate`,
    authSession.accessToken,
    {method: "POST", body: JSON.stringify({requests})},
    signal
  );

  return {
    email: authSession.email,
    documentId: created.documentId,
    documentUrl: `https://docs.google.com/document/d/${created.documentId}/edit`,
  };
}

export type GooglePersonContact = {
  resourceName: string;
  name: string;
  email?: string;
  phone?: string;
};

export async function fetchGoogleContacts(
  options: {query?: string; pageSize?: number} = {},
  signal?: AbortSignal
): Promise<{email: string | null; contacts: GooglePersonContact[]}> {
  const authSession = await authorizeGoogleWorkspace([contactsReadonlyScope], signal);
  const query = (options.query || "").trim();
  const pageSize = Math.min(100, Math.max(10, options.pageSize ?? 50));

  type PeopleResource = {
    resourceName?: string;
    names?: {displayName?: string}[];
    emailAddresses?: {value?: string}[];
    phoneNumbers?: {value?: string}[];
  };

  let peopleList: PeopleResource[] = [];
  if (query) {
    const res = await googleApiJson<{results?: {person?: PeopleResource}[]}>(
      `https://people.googleapis.com/v1/people:searchContacts?query=${encodeURIComponent(query)}&pageSize=${Math.min(30, pageSize)}&readMask=names,emailAddresses,phoneNumbers`,
      authSession.accessToken,
      {},
      signal
    );
    peopleList = (res.results ?? []).map(r => r.person).filter((p): p is PeopleResource => Boolean(p));
  } else {
    const res = await googleApiJson<{connections?: PeopleResource[]}>(
      `https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=${pageSize}&sortOrder=FIRST_NAME_ASCENDING`,
      authSession.accessToken,
      {},
      signal
    );
    peopleList = res.connections ?? [];
  }

  const seen = new Set<string>();
  const contacts: GooglePersonContact[] = [];
  for (const person of peopleList) {
    const name = (person.names?.[0]?.displayName || "").trim().slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    contacts.push({
      resourceName: person.resourceName || name,
      name,
      ...(person.emailAddresses?.[0]?.value ? {email: person.emailAddresses[0].value.trim().slice(0, 120)} : {}),
      ...(person.phoneNumbers?.[0]?.value ? {phone: person.phoneNumbers[0].value.trim().slice(0, 40)} : {}),
    });
  }
  return {email: authSession.email, contacts};
}
