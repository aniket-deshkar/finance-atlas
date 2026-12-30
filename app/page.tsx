"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addAccount, amountFromInput, balance, blank, currentMonth, displayPeriod, field,
  kinds, money, monthLabel, monthShift, reportPeriod, row, rows, statementAmounts, today, validDate,
  type Account, type EntryKind, type Ledger
} from "../lib/ledger";
import { clearUnlockGuard, decryptVault, deriveKey, forgetSession, hasRecoverySlot, installVault, preference, readUnlockGuard, readVault, recordUnlockFailure, rekeyVaultPassphrase, rememberSession, rememberSessionKey, resumeSession, saveSnapshot, saveVault, unlockWithRecoveryKey, type Envelope } from "../lib/vault";
import { cloudConfigured, connectCloud, disconnectCloud, getCloudUser, restoreCloudConnection, resumeWebCloudSignIn, watchCloudConnection, type CloudIdentity } from "../lib/cloud";
import { getEnrolledPasskey, unlockWithPasskey } from "../lib/passkey";
import { fetchSnapshot, readHead, type CloudHead } from "../lib/cloud-sync";
import { AttentionPanel } from "./attention";
import {addReminder, personalReminders, snoozedAttention} from "../lib/attention";
import type {AssistantDraft, TransactionDraft} from "../lib/assistant-actions";
import {collectionTag} from "../lib/finance-answers";
import { Icon } from "./icons";
import { Overview } from "./overview";
import {orderedViews, views, viewIds, type View} from "../lib/navigation";
import {CommandMenu, MobileDock, PeriodPicker, SectionNav, Sidebar} from "./shell";
import { enforceHistory, matchRecordedBills, obligations, reconcileBalance, removeUnusedAccount, saveTransaction, settingsV6, validateFinance } from "../lib/finance";
import { base64 } from "../lib/files";
import {desktopInvoke, isDesktop} from "../lib/desktop";
import { BillsView, BudgetView, CalendarView, DailyView, EmiView, ForecastView, GoalsView, SalaryView } from "./planning";
import { BalanceFields, DebtView, InsightsView, ReceiptsView, ReconcileView, ReportView, RewardsView, SettingsExtras } from "./records";
import { StatementsView } from "./statements";
import { amount, Editor, Input, Select, UpcomingChooser, value, type FeatureProps } from "./feature-ui";
import { LedgerHistory } from "./transactions";
import { AlertReview } from "./alert-review";
import type { AlertSuggestion } from "../lib/alert-parser";
import {isAndroid} from "../lib/android";
import {matchingMessageAccount, recordedMessageFingerprints, recordMessage, type MessageDraft} from "../lib/message-import";
import {Assistant, AssistantSettings} from "./assistant";
import {UiProvider} from "./ui-provider";
import {Welcome} from "./welcome";
import {BackupPanel} from "./backup-panel";
import {SettingsLayout, settingsGroup, type SettingsGroup} from "./settings";
import {PageBrief} from "./page-brief";
import {WorkspaceAtmosphere} from "./workspace-atmosphere";
import {AnimatePresence, useReducedMotion} from "motion/react";
import {SaveStatus} from "./save-status";
import {DynamicIsland} from "./dynamic-island";
import {DisclosureDrawer, ViewStage} from "./motion-primitives";
import {SlidingTabs} from "./components-21st";
import {AccountCard, institutionOptions, networkOptions} from "./accounts";
import {AutomationSettings, StatementQueue, DocumentsView} from "./documents";
import {InvestmentsView, PolicyResearch, TaxView, VehiclesView} from "./assets";
import {demoLedger} from "../lib/demo";

type Route = {view: View; accountId: string; scroll: number};

type Session = { ledger: Ledger; key: CryptoKey; envelope: Envelope };

const describe = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";
const formatDate = (date: string) => validDate(date) ? new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
}).format(new Date(date + "T12:00:00Z")) : "—";

function Section({ title, children, action, hidden = false }: { title: string; children: ReactNode; action?: ReactNode; hidden?: boolean }) {
  return <section className="panel" hidden={hidden}><div className="panel-head"><h2>{title}</h2>{action}</div>{children}</section>;
}

function AccountForm({ledger, save, asOf, close, busy, error}: FeatureProps & {close: () => void}) {
  const [type, setType] = useState<Account["type"]>("bank");
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  return <form className="atlas-account-form" onSubmit={async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const ok = await save(l => {
      const account: Account = {
        id: crypto.randomUUID(), name: String(data.get("name")).trim(), type, openingDate: String(data.get("date")),
        opening: amountFromInput(value(data, "opening") || "0"),
        institution: type === "cash" ? "" : value(data, "institution"),
        network: type === "credit" ? value(data, "network") : "",
        messageEnding: type === "cash" ? "" : value(data, "messageEnding"),
        statementDay: type === "credit" ? Number(data.get("statementDay")) : 15,
        dueDay: type === "credit" ? Number(data.get("dueDay")) : 5,
        dueOffset: type === "credit" ? Number(data.get("dueOffset")) : 1,
        limit: type === "credit" ? amountFromInput(String(data.get("limit"))) : 0
      };
      if (account.type === "credit" && account.dueOffset === 0 && Number(account.dueDay) <= Number(account.statementDay))
        throw new Error("The due day must follow the statement day for a same-month due date.");
      if (account.openingDate > asOf) throw new Error("Choose an opening date no later than today.");
      return addAccount(l, account);
    });
    if (ok) close();
  }}>
    <div className="atlas-span atlas-form-segment-wrap">
      <SlidingTabs
        variant="neutral"
        label="Account type"
        value={type}
        reduced={reduced}
        onChange={setType}
        items={[
          {id: "bank", label: "Bank account", icon: "bank"},
          {id: "cash", label: "Cash wallet", icon: "wallet"},
          {id: "credit", label: "Credit card", icon: "card"}
        ]}
      />
      <select className="sr-only" name="accountType" tabIndex={-1} aria-hidden="true" value={type} onChange={event => setType(event.target.value as Account["type"])}>
        <option value="bank">Bank</option><option value="cash">Cash</option><option value="credit">Credit card</option>
      </select>
    </div>
    <label className="atlas-span">Account name<input name="name" required maxLength={100} placeholder={type === "credit" ? "e.g. HDFC Regalia or Axis Ace" : type === "cash" ? "e.g. Wallet Cash" : "e.g. HDFC Savings"} /></label>
    <label>Opening amount ₹<input name="opening" inputMode="decimal" defaultValue="0" placeholder="0.00" /></label>
    <label>Opening date<input name="date" type="date" required max={asOf} defaultValue={asOf} /></label>
    {type !== "cash" && <>
      <Select name="institution" label="Bank or issuer" options={institutionOptions} required={false} placeholder="Detect from account name" />
      <label>Last 4 digits (optional)<input name="messageEnding" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="e.g. 4821" /></label>
    </>}
    <div className="atlas-span"><DisclosureDrawer open={type === "credit"} reduced={reduced}>
      <div className="atlas-account-details atlas-credit-grid">
        <Select name="network" label="Card network" options={networkOptions} required={false} placeholder="Detect from card name" />
        <label>Credit limit ₹<input name="limit" type="number" min="0" step="0.01" required={type === "credit"} placeholder="100000" /></label>
        <label>Statement day<input name="statementDay" type="number" min="1" max="31" required={type === "credit"} defaultValue="15" /></label>
        <label>Payment due day<input name="dueDay" type="number" min="1" max="31" required={type === "credit"} defaultValue="5" /></label>
        <label className="atlas-span">Due month<select name="dueOffset"><option value="1">Following month</option><option value="0">Statement month</option></select></label>
      </div>
    </DisclosureDrawer></div>
    {error && <p className="error atlas-span" role="alert">{error}</p>}
    <div className="dialog-actions atlas-span"><button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className="primary" type="submit" disabled={busy}><Icon name="check" /><span>{busy ? "Saving…" : "Add account"}</span></button></div>
  </form>;
}

const entryTypeMeta: Record<EntryKind, {icon: "expense" | "income" | "transfer" | "card" | "refresh"; tone: string}> = {
  expense: {icon: "expense", tone: "rose"},
  income: {icon: "income", tone: "emerald"},
  transfer: {icon: "transfer", tone: "sky"},
  cardPayment: {icon: "card", tone: "violet"},
  refund: {icon: "refresh", tone: "amber"}
};

function TransactionForm({ledger, save, asOf, close, busy, error, month, onImport, draft, onRecorded}: FeatureProps & {
  close: () => void; onImport: () => void; draft?: TransactionDraft; onRecorded?: () => void;
}) {
  const [mode, setMode] = useState<"Manual" | "Paste alert" | "Record payment">("Manual");
  const [type, setType] = useState<EntryKind | "">(draft?.type ?? "expense");
  const [templateId, setTemplateId] = useState("");
  const [alert, setAlert] = useState<AlertSuggestion | MessageDraft | null>(null);
  const message = alert && "fingerprint" in alert ? alert : null;
  const [alertRevision, setAlertRevision] = useState(0);
  const [destination, setDestination] = useState(draft ? draft.destinationId : ledger.accounts.find(a => a.type === "credit")?.id || "");
  const [sourceAccount, setSourceAccount] = useState(draft?.accountId ?? "");
  const [transferDestination, setTransferDestination] = useState(draft?.destinationId ?? "");
  const [showPeople, setShowPeople] = useState(false);
  const [showMeta, setShowMeta] = useState(Boolean(draft));
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const templates = rows(settingsV6(ledger).merchantTemplates);
  const template = templates.find(t => t.id === templateId);
  const accounts = ledger.accounts.filter(account => !["income", "transfer", "cardPayment"].includes(type) || account.type !== "credit");
  const source = accounts.some(account => account.id === sourceAccount) ? sourceAccount : !draft && !message && accounts.length === 1 ? accounts[0].id : "";
  const transferAccounts = accounts.filter(account => account.id !== source);
  const receiving = transferAccounts.some(account => account.id === transferDestination) ? transferDestination :
    !draft && source && transferAccounts.length === 1 ? transferAccounts[0].id : "";
  const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
  const statements = type === "cardPayment" ? rows(ledger.settings.cardStatements).filter(st => st.cardId === destination &&
    field(st, "statementDate") <= asOf && statementAmounts(ledger, st, asOf).due > 0) : [];
  const period = displayPeriod(ledger, month, asOf);
  const suggested = !alert && !template ? draft : undefined;
  const defaultDate = alert ? alert.date : suggested?.date ?? asOf;
  return <div className="atlas-transaction-composer">
    <SlidingTabs
      variant="neutral"
      label="Transaction entry method"
      value={mode}
      reduced={reduced}
      onChange={next => {if (!busy) setMode(next);}}
      items={[
        {id: "Manual", label: "Manual", icon: "edit"},
        {id: "Paste alert", label: isAndroid() ? "Messages" : "Paste alert", icon: "bell"},
        {id: "Record payment", label: "Record payment", icon: "check"}
      ]}
    />
    {mode === "Record payment" && <UpcomingChooser ledger={ledger} save={save} asOf={asOf} monthEnd={period.end} busy={busy} error={error} />}
    {mode === "Paste alert" && <AlertReview recorded={recordedMessageFingerprints(ledger)} useSuggestion={suggestion => {
      const draft = "fingerprint" in suggestion ? suggestion : null;
      setTemplateId("");setSourceAccount(draft && !draft.needsTypeReview ? matchingMessageAccount(ledger.accounts, draft)?.id || "" : "");
      setType(draft?.needsTypeReview ? "" : suggestion.type);setAlert(suggestion);setAlertRevision(i => i + 1);
      if (!suggestion.date) setShowMeta(true);
      setMode("Manual");
    }} />}
    <div hidden={mode !== "Manual"}>
    {alert && <p className="editor-note">Check the fields from your alert.{alert.accountHint && " Account ending " + alert.accountHint + "."}{message?.needsTypeReview && " Choose a type for the transfer or repayment."}{message?.dateFromInbox && " The suggested date is when the SMS arrived."}</p>}
    {templates.length > 0 && <label className="upcoming-chooser">Quick entry template<select value={templateId} disabled={busy} onChange={event => {
      const selected = templates.find(t => t.id === event.target.value);setTemplateId(event.target.value);setAlert(null);
      if (selected) {setType(field(selected, "type") as EntryKind);setSourceAccount(field(selected, "accountId"));}
    }}><option value="">No template</option>{templates.map(t => <option key={field(t, "id")} value={field(t, "id")}>{field(t, "name")}</option>)}</select></label>}
    <form key={templateId + "-" + alertRevision} onSubmit={async event => {
      event.preventDefault();const data = new FormData(event.currentTarget);
      if (!type) return;
      const statement = statements.find(item => item.id === data.get("statement"));
      if (await save(current => {
        const defaultMode = message?.paymentMode || "Other";
        const record = () => saveTransaction(current, {
        id: crypto.randomUUID(), type, date: value(data, "date") || defaultDate, accountId: value(data, "account"),
        toId: type === "transfer" ? value(data, "destination") : type === "cardPayment" ? destination : "",
        category: ["transfer", "cardPayment"].includes(type) ? "" : value(data, "category"), amount: amount(data, "amount"),
        ...(statement ? {cardStatementId: statement.id} : {}), paymentMode: value(data, "mode") || defaultMode,
        subscription: data.has("subscription"), subscriptionFrequency: value(data, "frequency"), note: value(data, "note"), confirmDuplicate: data.has("confirmDuplicate"),
        person: value(data, "person"), collection: collectionTag(value(data, "collection"))
        }, asOf);
        return message ? recordMessage(current, message.fingerprint, record) : record();
      })) {onRecorded?.();close();}
    }}>
      <fieldset className="atlas-compose-fields" disabled={busy}>
      <div className="atlas-span atlas-type-pills" role="group" aria-label="Transaction type">
        {(Object.keys(kinds) as EntryKind[]).map(kind => {
          const active = type === kind;
          const meta = entryTypeMeta[kind];
          return <button key={kind} type="button" className="atlas-type-pill" data-active={active} data-tone={meta.tone}
            aria-pressed={active} onClick={() => setType(kind)}>
            <Icon name={meta.icon} /><span>{kinds[kind]}</span>
          </button>;
        })}
        <select className="sr-only" name="type" required tabIndex={-1} aria-hidden="true" value={type} onChange={event => setType(event.target.value as EntryKind | "")}>
          <option value="">Choose transaction type</option>
          {(Object.keys(kinds) as EntryKind[]).map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}
        </select>
      </div>
      <label className="atlas-compose-amount">Amount ₹<input name="amount" placeholder="0.00" inputMode="decimal" defaultValue={alert?.amount || Number(template?.amount) || suggested?.amount || ""} required /></label>
      <label>{type === "transfer" || type === "cardPayment" ? "Pay from" : "Account"}<select name="account" required value={source} onChange={event => setSourceAccount(event.target.value)}>
        <option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      {type === "transfer" && <label>Transfer to<select name="destination" required value={receiving} onChange={event => setTransferDestination(event.target.value)}><option value="">Choose destination</option>
        {transferAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}
      {type === "cardPayment" && <><label>Credit card<select name="repaymentCard" required value={destination} onChange={event => setDestination(event.target.value)}>
        <option value="">Choose credit card</option>
        {ledger.accounts.filter(a => a.type === "credit").map(card => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
        <label>Card statement paid<select key={destination} name="statement" defaultValue=""><option value="">Prepayment / no statement link</option>
          {statements.map(statement => <option key={field(statement, "id")} value={field(statement, "id")}>{formatDate(field(statement, "statementDate"))} · {money(statementAmounts(ledger, statement, asOf).due)} due</option>)}
        </select></label></>}
      {type && type !== "transfer" && type !== "cardPayment" && <label>Category<select name="category" required key={draft ? type : undefined}
        defaultValue={suggested ? categories.find(category => category === suggested.category) ?? "" : field(template ?? {}, "category")}>
        {draft && <option value="">Choose category</option>}
        {categories.map(category => <option key={category}>{category}</option>)}</select></label>}
      <label className="atlas-transaction-note">Notes <span>(optional)</span><input name="note" maxLength={1200} defaultValue={suggested?.note ?? field(template ?? {}, "note")} placeholder="Merchant, detail or #tag" /></label>
      <div className="atlas-span atlas-compose-toggles">
        <button type="button" className="atlas-disclosure-toggle" aria-expanded={showPeople} onClick={() => setShowPeople(v => !v)}>
          <Icon name="sliders" /><span>Person &amp; collection</span><Icon name={showPeople ? "up" : "down"} />
        </button>
        <button type="button" className="atlas-disclosure-toggle" aria-expanded={showMeta} onClick={() => setShowMeta(v => !v)}>
          <Icon name="calendar" /><span>Date, mode &amp; recurring</span><Icon name={showMeta ? "up" : "down"} />
        </button>
      </div>
      <div className="atlas-span" hidden={!showPeople}><DisclosureDrawer open={showPeople} reduced={reduced}>
        <div className="atlas-entry-options"><div className="filter-row">
          <label>Person<input name="person" maxLength={80} placeholder="Who was it for?" /></label>
          <label>Collection<input name="collection" maxLength={60} placeholder="Trip, birthday, or other event" /></label>
        </div></div>
      </DisclosureDrawer></div>
      <div className="atlas-span" hidden={!showMeta}><DisclosureDrawer open={showMeta} reduced={reduced}>
        <div className="atlas-entry-options"><div className="filter-row">
        <label>Date<input name="date" type="date" required={showMeta} defaultValue={defaultDate} /></label>
        <label>Payment mode<select name="mode" defaultValue={message?.paymentMode || "Other"}><option>Other</option><option>UPI</option><option>Bank transfer</option><option>Auto-debit</option><option>Cash</option><option>Credit card</option></select></label>
        <label className="checkbox"><input name="confirmDuplicate" type="checkbox" />Confirm this is a separate identical entry</label>
        {type === "expense" && <><label className="checkbox"><input name="subscription" type="checkbox" />This expense is a subscription</label>
          <label>Subscription repeat<select name="frequency"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option><option value="d28">Every 28 days</option></select></label></>}
        </div></div>
      </DisclosureDrawer></div>
      {error && <p className="error atlas-span" role="alert">{error}</p>}
      <div className="dialog-actions atlas-span"><button type="button" onClick={close}>Cancel</button>
        <button className="primary" type="submit"><Icon name="check" /><span>{busy ? "Recording…" : "Record transaction"}</span></button></div>
      </fieldset>
    </form>
    </div>
    <button type="button" className="atlas-import-shortcut" disabled={busy} onClick={onImport}><Icon name="file" /><span>Import bank or card statement</span><Icon name="right" /></button>
  </div>;
}

export default function Page() {
  const demoMode = process.env.NEXT_PUBLIC_ATLAS_DEMO === "true";
  const systemReducedMotion = useReducedMotion();
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {setDesktop(isDesktop());}, []);
  const [existing, setExisting] = useState<Envelope | null | undefined>();
  const [welcomeHead, setWelcomeHead] = useState<CloudHead | null>(null);
  const [welcomeConnected, setWelcomeConnected] = useState<boolean | null>(() => cloudConfigured ? null : false);
  const [cloudIdentity, setCloudIdentity] = useState<CloudIdentity | null>(null);
  const [hasPasskey, setHasPasskey] = useState(false);
  const [hasRecovery, setHasRecovery] = useState(false);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const preferenceTheme = session && row(session.ledger.settings.appearance).theme;
  const selectedTheme = session ? preferenceTheme === "dark" || (preferenceTheme === "system" && systemDark) ? "dark" : "light" : null;
  useEffect(() => {
    let theme = selectedTheme;
    try { theme ??= localStorage.getItem("atlas-appearance") === "dark" ? "dark" : "light"; }
    catch { theme ??= "light"; }
    document.documentElement.dataset.theme = theme;
    if (isDesktop()) void desktopInvoke("set_native_theme", {theme}).catch(() => {});
    if (selectedTheme) try { localStorage.setItem("atlas-appearance", selectedTheme); } catch { /* The vault remains the source of truth. */ }
  }, [selectedTheme]);
  const [view, setView] = useState<View>("Overview");
  const [navDrawer, setNavDrawer] = useState(false);
  const navOpener = useRef<HTMLButtonElement | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsGroup>("preferences");
  function confirmLeavingSettings() {
    return !document.querySelector("form[data-dirty]") || window.confirm("Discard unsaved preferences?");
  }
  useEffect(() => {
    if (view !== "Data & settings") return;
    function warnIfDirty(event: BeforeUnloadEvent) {
      if (!document.querySelector("form[data-dirty]")) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warnIfDirty);
    return () => window.removeEventListener("beforeunload", warnIfDirty);
  }, [view]);
  const [assistantMount, setAssistantMount] = useState<HTMLDivElement | null>(null);
  const restoreRequested = useRef(false);
  const [cloudMount, setCloudMount] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!navDrawer) return;
    const desktopLayout = window.matchMedia("(min-width: 901px)");
    const close = () => {if (desktopLayout.matches) setNavDrawer(false);};
    desktopLayout.addEventListener("change", close);
    return () => desktopLayout.removeEventListener("change", close);
  }, [navDrawer]);
  const [month, setMonth] = useState("");
  const [clockDay, setClockDay] = useState(today);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const exported = (event: Event) => {
      const detail = (event as CustomEvent<{message?: string; error?: string}>).detail;
      if (detail?.error) setError(detail.error);
      else if (detail?.message) setNotice(detail.message);
    };
    window.addEventListener("atlas-export-status", exported);
    return () => window.removeEventListener("atlas-export-status", exported);
  }, []);
  const [busy, setBusy] = useState(false);
  const [entryOpen, setEntryOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState<{draft: AssistantDraft; generation: number} | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [focusedCard, setFocusedCard] = useState("");
  const navigation = useRef<Route>({view: "Overview", accountId: "", scroll: 0});
  const previousRoutes = useRef<Route[]>([]);
  const [backDepth, setBackDepth] = useState(0);
  const [balanceAccount, setBalanceAccount] = useState<Account | null>(null);
  const [accountEdit, setAccountEdit] = useState<Account | null>(null);
  const busyRef = useRef(false);
  const activeSession = useRef<Session | null>(null);
  const sessionGeneration = useRef(0);
  const renderGeneration = sessionGeneration.current;
  const activeDraft = assistantDraft?.generation === renderGeneration ? assistantDraft.draft : null;
  const idleMinutes = session ? Number(settingsV6(session.ledger).idleLockMinutes) : 0;
  const lockOnHide = session ? settingsV6(session.ledger).lockOnHide === true : false;
  const unlocked = !!session;
  const lockChannel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("finance-atlas-lock");
    lockChannel.current = channel;
    channel.onmessage = event => {
      if (event.data?.type === "lock" && activeSession.current) lockWorkspace(true);
    };
    return () => {
      lockChannel.current = null;
      channel.close();
    };
  }, []);
  useEffect(() => {
    if (!unlocked || !lockOnHide) return;
    const onHide = () => {
      if (document.visibilityState === "hidden" && activeSession.current) lockWorkspace(false);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [unlocked, lockOnHide]);
  useEffect(() => {
    const restoreRoute = () => {
      const url = new URL(window.location.hash.slice(1) || "/overview", window.location.origin);
      const resolved = url.pathname.startsWith("/settings/") ? "Data & settings" : views.find(item => "/" + viewIds[item] === url.pathname) ?? "Overview";
      if (resolved !== "Data & settings" && !confirmLeavingSettings()) {
        const section = document.querySelector(".settings-index [aria-current]")?.getAttribute("data-section") || "preferences";
        window.history.pushState({atlasDepth:(Number(window.history.state?.atlasDepth) || 0) + 1}, "", "#/settings/" + section);
        return;
      }
      if (resolved === "Data & settings") setSettingsSection(settingsGroup(url.pathname.split("/")[2] || url.searchParams.get("account") || "", demoMode));
      const destination = demoMode && resolved === "Assistant" ? "Overview" : resolved;
      const accountId = resolved === "Data & settings" ? "" : url.searchParams.get("account") ?? "";
      navigation.current = {view: destination, accountId, scroll: 0};
      setView(destination);setFocusedCard(accountId);setEntryOpen(false);setAccountOpen(false);setBriefOpen(false);setCommandOpen(false);setNavDrawer(false);
      setAssistantDraft(null);
      setError("");setNotice("");
      setBackDepth(Number(window.history.state?.atlasDepth) || 0);
      requestAnimationFrame(() => workspaceScroll().scrollTo({top: 0}));
    };
    restoreRoute();
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, []);
  useEffect(() => {
    if (!unlocked || ![5, 15, 30, 60].includes(idleMinutes)) return;
    let lastActivity = Date.now(), active = true;
    const check = () => {
      if (!active || Date.now() - lastActivity < idleMinutes * 60_000) return false;
      if (!busyRef.current) {active = false;lock();}
      return true;
    };
    const activity = (event: Event) => {if (event.isTrusted && !check()) lastActivity = Date.now();};
    const visible = () => {if (!document.hidden) check();};
    for (const name of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(name, activity, {passive: true});
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(check, 1000);
    return () => {
      active = false;clearInterval(timer);window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
      for (const name of ["pointerdown", "keydown", "wheel", "touchstart"]) window.removeEventListener(name, activity);
    };
  }, [unlocked, idleMinutes]);
  useEffect(() => {
    const refresh = () => setClockDay(today());
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {clearInterval(timer);window.removeEventListener("focus", refresh);};
  }, []);
  useEffect(() => {
    if (!session || busyRef.current) return;
    const matched = matchRecordedBills(structuredClone(session.ledger), clockDay);
    if (JSON.stringify(matched) !== JSON.stringify(session.ledger)) void save(() => matched);
  }, [session, clockDay]);
  useEffect(() => {
    if (!session || !settingsV6(session.ledger).notifications || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let live = true;
    const notify = async () => {
      const day = today(), last = await preference<string>("last-reminder-day");
      if (!live || last === day) return;
      const period = displayPeriod(session.ledger, currentMonth(session.ledger, day), day);
      const snoozed = snoozedAttention(session.ledger, day);
      const hasDue = settingsV6(session.ledger).reminders !== false && obligations(session.ledger, period.start, day, day)
        .some(item => item.impact === "out" && !snoozed.has("due:" + item.id));
      const hasPersonal = personalReminders(session.ledger).some(item => item.date <= day && !snoozed.has(item.id));
      if (!hasDue && !hasPersonal) return;
      if (live) {
        new Notification("Finance Atlas reminder", {body: "Open Atlas Brief to review your due payments and reminders.", tag: "finance-atlas-dues"});
        await preference("last-reminder-day", day);
      }
    };
    void notify().catch(() => {});
    const timer = setInterval(() => {void notify().catch(() => {});}, 60000);
    return () => {live = false;clearInterval(timer);};
  }, [session]);
  useEffect(() => {
    if (!session) return;
    const shortcut = (event: KeyboardEvent) => {
      if (busyRef.current || document.querySelector("dialog[open], [role=dialog]:not([hidden])")) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();setCommandOpen(true);return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        void save(s => {
          const ui = row(s.settings.uiCustomization);
          const navPlace = field(ui, "navPlacement") || "left";
          if (!["left", "right", "compact"].includes(navPlace)) return s;
          const isCollapsed = ui.sidebarCollapsed === true || (navPlace === "compact" && ui.sidebarCollapsed !== false);
          return {...s, settings: {...s.settings, uiCustomization: {...ui, sidebarCollapsed: !isCollapsed}}};
        });
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey ||
          (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable=true]"))) return;
      if (event.key.toLowerCase() === "n") {
        if (row(session.ledger.settings.appearance).private === true) return;
        event.preventDefault();
        if (session.ledger.accounts.length) setEntryOpen(true);
        else {navigate("Accounts");setAccountOpen(true);}
      }
      if (/^[0-9]$/.test(event.key)) {
        const target = orderedViews(session.ledger)[event.key === "0" ? 9 : Number(event.key) - 1];
        if (target) {event.preventDefault();navigate(target);}
      }
      if (event.key.toLowerCase() === "p") {
        event.preventDefault();void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), private: !row(s.settings.appearance).private}}}));
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [session]);

  useEffect(() => {
    if (demoMode || !cloudConfigured) return;
    return watchCloudConnection((connected, identity) => {
      setWelcomeConnected(connected);
      setCloudIdentity(identity);
      if (!connected) setWelcomeHead(null);
    });
  }, [demoMode]);

  useEffect(() => {
    if (demoMode) return;
    const scope = existing ? base64(existing.salt) : welcomeHead?.salt ?? "";
    if (!scope) {
      setHasPasskey(false);setHasRecovery(false);
      return;
    }
    let active = true;
    void Promise.all([getEnrolledPasskey(scope), hasRecoverySlot(scope), readUnlockGuard()]).then(([pk, rec, guard]) => {
      if (!active) return;
      setHasPasskey(Boolean(pk));
      setHasRecovery(Boolean(rec));
      setLockoutUntil(guard.lockedUntil > Date.now() ? guard.lockedUntil : 0);
    }).catch(() => {});
    return () => {active = false;};
  }, [demoMode, existing, welcomeHead, session]);

  useEffect(() => {
    let live = true;
    if (demoMode) {
      if (window.location.origin !== "https://finance-atlas-demo-28fd15da.web.app" && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
        setError("The demo must run on its dedicated origin.");setExisting(null);return;
      }
      void (async () => {
        const existingDemo = await readVault();
        const salt = existingDemo?.salt ?? crypto.getRandomValues(new Uint8Array(16));
        const key = await deriveKey("public-fictional-demo-workspace", salt);
        const ledger = validateFinance(existingDemo ? await decryptVault(existingDemo,key) : demoLedger(),today());
        const envelope = existingDemo ?? await saveVault(ledger,key,salt,null);
        if (!live) return;
        const restored = {ledger,key,envelope};
        sessionGeneration.current++;activeSession.current = restored;setSession(restored);
        setExisting(envelope);setMonth(currentMonth(ledger,today()));
      })().catch(() => {if (live) {setExisting(null);setError("The demo workspace could not be opened. Clear this demo site's data and reload.");}});
      return () => {live = false;};
    }
    readVault().then(async value => {
      try {
        const redirected = await resumeWebCloudSignIn();
        if (redirected || (!value && await restoreCloudConnection())) {
          const head = value ? null : await readHead(AbortSignal.timeout(20_000));
          if (live) {
            setWelcomeHead(head);
            setWelcomeConnected(true);
            setCloudIdentity(getCloudUser());
          }
        }
      } catch (problem) {
        if (live) setError(describe(problem));
      }
      if (!live) return;
      setExisting(value);
      if (value) {
        const key = await resumeSession(value);
        if (key) {
          const ledger = validateFinance(await decryptVault(value, key), today());
          if (!live) return;
          const restored = {ledger, key, envelope: value};
          sessionGeneration.current++;
          activeSession.current = restored;
          setSession(restored);
          setMonth(currentMonth(ledger, today()));
        }
      }
      if (live) setExisting(value);
    }).catch(() => {
      void forgetSession().catch(() => {});
      if (live) setError("This browser could not open its encrypted workspace storage.");
    });
    return () => { live = false; };
  }, []);

  async function connectWelcome() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const signal = AbortSignal.timeout(125_000);
      await connectCloud(signal);
      setWelcomeConnected(true);
      setCloudIdentity(getCloudUser());
      if (!existing) setWelcomeHead(await readHead(signal));
    } catch (problem) {
      await disconnectCloud().catch(() => {});
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function disconnectWelcome() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await disconnectCloud();
      setWelcomeHead(null);
      setWelcomeConnected(false);
      setCloudIdentity(null);
    } catch (problem) {
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function activateUnlocked(key: CryptoKey, ledger: Ledger, envelope: Envelope, sessionPassphrase?: string, unlockNotice = "") {
    await clearUnlockGuard().catch(() => {});
    setLockoutUntil(0);
    setWelcomeHead(null);
    setExisting(envelope);
    setClockDay(today());
    setMonth(currentMonth(ledger, today()));
    const cfg = settingsV6(ledger);
    const keepSession = cfg.keepTabSession !== false;
    if (keepSession) {
      if (sessionPassphrase) await rememberSession(sessionPassphrase, envelope.salt, Number(cfg.idleLockMinutes)).catch(() => {});
      else await rememberSessionKey(key, envelope.salt, Number(cfg.idleLockMinutes)).catch(() => {});
    } else {
      await forgetSession().catch(() => {});
    }
    if (key.extractable) {
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
      try { key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); }
      finally { raw.fill(0); }
    }
    const unlocked = {ledger, key, envelope};
    sessionGeneration.current++;
    activeSession.current = unlocked;
    setSession(unlocked);
    if (unlockNotice) setNotice(unlockNotice);
  }

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || existing === undefined) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const passphrase = String(data.get("passphrase") ?? "");
    const guard = await readUnlockGuard().catch(() => ({failures: 0, lockedUntil: 0}));
    if (guard.lockedUntil > Date.now()) {
      setLockoutUntil(guard.lockedUntil);
      return;
    }
    if (!existing && !welcomeHead && (passphrase.length < 12 || passphrase !== data.get("confirm"))) {
      setError("Choose a passphrase of at least 12 characters and confirm it.");
      return;
    }
    form.reset();
    setError("");
    busyRef.current = true;
    setBusy(true);
    try {
      const latest = await readVault();
      if ((latest?.revision ?? null) !== (existing?.revision ?? null)) {
        setExisting(latest);
        setError("The vault changed in another tab. Try again.");
        return;
      }
      const snapshot = existing ?? (welcomeHead ? await fetchSnapshot(welcomeHead, AbortSignal.timeout(45_000)) : null);
      const salt = snapshot?.salt ?? crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKey(passphrase, salt, false);
      const initial = blank();
      initial.settings = {...initial.settings, dailyV6: {idleLockMinutes: 15, keepTabSession: false}, appearance:{theme:"system"}};
      const ledger = validateFinance(snapshot ? await decryptVault(snapshot, key) : initial, today());
      if (snapshot && !existing) await installVault(snapshot, null);
      const envelope = snapshot ?? await saveVault(ledger, key, salt, null);
      await activateUnlocked(key, ledger, envelope, passphrase);
    } catch (problem) {
      if ((existing || welcomeHead) && problem instanceof DOMException && problem.name === "OperationError") {
        const nextGuard = await recordUnlockFailure().catch(() => ({failures: 0, lockedUntil: 0}));
        if (nextGuard.lockedUntil > Date.now()) setLockoutUntil(nextGuard.lockedUntil);
        setError("Could not unlock the vault. Check the passphrase.");
      } else {
        setError(describe(problem));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function unlockPasskeyAction() {
    if (busyRef.current || existing === undefined) return;
    const guard = await readUnlockGuard().catch(() => ({failures: 0, lockedUntil: 0}));
    if (guard.lockedUntil > Date.now()) {
      setLockoutUntil(guard.lockedUntil);
      return;
    }
    setError("");
    busyRef.current = true;
    setBusy(true);
    try {
      const snapshot = existing ?? (welcomeHead ? await fetchSnapshot(welcomeHead, AbortSignal.timeout(45_000)) : null);
      if (!snapshot) throw new Error("No encrypted vault found.");
      const key = await unlockWithPasskey(snapshot, true);
      const ledger = validateFinance(await decryptVault(snapshot, key), today());
      if (snapshot && !existing) await installVault(snapshot, null);
      await activateUnlocked(key, ledger, snapshot);
    } catch (problem) {
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function unlockRecoveryAction(code: string) {
    if (busyRef.current || existing === undefined) return;
    const guard = await readUnlockGuard().catch(() => ({failures: 0, lockedUntil: 0}));
    if (guard.lockedUntil > Date.now()) {
      setLockoutUntil(guard.lockedUntil);
      return;
    }
    setError("");
    busyRef.current = true;
    setBusy(true);
    try {
      const snapshot = existing ?? (welcomeHead ? await fetchSnapshot(welcomeHead, AbortSignal.timeout(45_000)) : null);
      if (!snapshot) throw new Error("No encrypted vault found.");
      const key = await unlockWithRecoveryKey(snapshot, code, true);
      const ledger = validateFinance(await decryptVault(snapshot, key), today());
      if (snapshot && !existing) await installVault(snapshot, null);
      await activateUnlocked(key, ledger, snapshot, undefined, "Unlocked with your recovery key. Choose Change passphrase and select Use recovery key instead.");
      navigate("Data & settings", "security");
      setNotice("Use your recovery key to change your passphrase.");
    } catch (problem) {
      const nextGuard = await recordUnlockFailure().catch(() => ({failures: 0, lockedUntil: 0}));
      if (nextGuard.lockedUntil > Date.now()) setLockoutUntil(nextGuard.lockedUntil);
      setError(problem instanceof DOMException && problem.name === "OperationError" ? "Recovery key did not match this vault." : describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function rekeyPassphraseAction(currentPassphrase: string, nextPassphrase: string, recovery: boolean) {
    const current = activeSession.current;
    if (!current || busyRef.current) throw new Error("Workspace is busy.");
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const keepSession = settingsV6(current.ledger).keepTabSession !== false;
      const rotated = await rekeyVaultPassphrase(current.envelope, recovery ? {recoveryKey:currentPassphrase} : currentPassphrase, nextPassphrase);
      if (activeSession.current !== current) {setExisting(rotated.envelope); return;}
      const ledger = validateFinance(rotated.ledger, today());
      const updated = {ledger, key: rotated.key, envelope: rotated.envelope};
      if (keepSession) await rememberSession(nextPassphrase, rotated.envelope.salt, Number(settingsV6(ledger).idleLockMinutes)).catch(() => {});
      if (activeSession.current !== current) {await forgetSession();setExisting(rotated.envelope);return;}
      lockChannel.current?.postMessage({type: "lock"});
      sessionGeneration.current++;
      activeSession.current = updated;
      setSession(updated);
      setExisting(rotated.envelope);
      setHasPasskey(false);
      setHasRecovery(false);
      setNotice("Vault passphrase rotated and local records re-encrypted.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function save(command: (ledger: Ledger) => Ledger, replacement = false, checkpoint = false, prepare?: import("../lib/finance").PrepareDeviceUpdate): Promise<boolean> {
    const current = activeSession.current;
    if (!current || busyRef.current || renderGeneration !== sessionGeneration.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const proposed = command(structuredClone(current.ledger));
      const ledger = validateFinance(matchRecordedBills(proposed, today()), today());
      if (replacement || checkpoint) await saveSnapshot(current.envelope, new Date().toISOString());
      if (!replacement) enforceHistory(current.ledger, ledger, today());
      const beforeRevision = Number(current.ledger.revision) || 0;
      ledger.revision = beforeRevision + 1;
      ledger.settings = {...ledger.settings, dailyV6: {...settingsV6(ledger), auditTrail: [...rows(settingsV6(ledger).auditTrail), {
        id: crypto.randomUUID(), at: new Date().toISOString(), from: beforeRevision, to: beforeRevision + 1,
        changes: replacement ? "Restored workspace backup" : view + " · " + (ledger.transactions.length - current.ledger.transactions.length) + " ledger entry change(s)"
      }].slice(-500)}};
      const update = await prepare?.();
      if (activeSession.current !== current || renderGeneration !== sessionGeneration.current) return false;
      const envelope = await saveVault(ledger, current.key, current.envelope.salt, current.envelope.revision, update);
      if (activeSession.current !== current || renderGeneration !== sessionGeneration.current) return false;
      if (replacement) sessionGeneration.current++;
      const updated = {...current, ledger, envelope};
      activeSession.current = updated;
      setSession(updated);
      setExisting(envelope);
      setNotice("Saved to this device.");
      return true;
    } catch (problem) {
      setError(describe(problem));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function restoreCloud(remote: Envelope, expected: string, passphrase: string, signal: AbortSignal) {
    const current = activeSession.current;
    if (!current || current.envelope.revision !== expected || busyRef.current) throw Error("The local vault changed. Review both copies again.");
    busyRef.current = true;setBusy(true);
    try {
      if (!passphrase && !current.envelope.salt.every((byte, index) => byte === remote.salt[index]))
        throw Error("Enter the cloud vault passphrase to use this copy.");
      const key = passphrase ? await deriveKey(passphrase, remote.salt) : current.key;
      let ledger: Ledger;
      try {ledger = validateFinance(await decryptVault(remote, key), today());}
      catch (problem) {
        if (problem instanceof DOMException && problem.name === "OperationError") throw Error("Could not unlock the cloud vault. Enter its passphrase.");
        throw problem;
      }
      signal.throwIfAborted();
      if (activeSession.current !== current) throw Error("Unlock the local workspace and try again.");
      await installVault(remote, expected);
      if (activeSession.current !== current) return;
      sessionGeneration.current++;
      const updated = {ledger, key, envelope: remote};
      activeSession.current = updated;
      setSession(updated);setExisting(remote);setMonth(currentMonth(ledger, today()));setEntryOpen(false);setAccountOpen(false);setAccountEdit(null);setBalanceAccount(null);
    } finally {busyRef.current = false;setBusy(false);}
  }

  async function reissueCloudRevision(expected: string) {
    const current = activeSession.current;
    if (!current || current.envelope.revision !== expected || busyRef.current) throw Error("The local vault changed. Review both copies again.");
    busyRef.current = true;setBusy(true);
    try {
      const envelope = await saveVault(current.ledger, current.key, current.envelope.salt, expected);
      if (activeSession.current !== current) throw Error("Unlock the local workspace and try again.");
      const updated = {...current, envelope};
      activeSession.current = updated;
      setSession(updated);setExisting(envelope);
      return envelope;
    } finally {busyRef.current = false;setBusy(false);}
  }

  function navigate(destination: View, accountId = "") {
    if (demoMode && destination === "Assistant") destination = "Overview";
    if (destination !== "Data & settings" && !confirmLeavingSettings()) return;
    const nextSection = settingsGroup(accountId, demoMode);
    if (destination === "Data & settings" && document.querySelector('form[data-draft="lock"][data-dirty]') &&
        nextSection !== "security" && !window.confirm("Discard unsaved lock settings?")) return;
    if (destination === "Data & settings") {
      setSettingsSection(nextSection);
      accountId = "";
      if (navigation.current.view === destination) window.history.replaceState(window.history.state, "", "#/settings/" + nextSection);
    }
    setNavDrawer(false);
    const current = navigation.current;
    if (current.view !== destination || current.accountId !== accountId) {
      previousRoutes.current.push({...current, scroll: workspaceScroll().scrollTop});
      if (previousRoutes.current.length > 60) previousRoutes.current.shift();
      setBackDepth(previousRoutes.current.length);
      const depth = (Number(window.history.state?.atlasDepth) || 0) + 1;
      window.history.pushState({atlasDepth: depth}, "", destination === "Data & settings" ? "#/settings/" + nextSection
        : "#/" + viewIds[destination] + (accountId ? "?account=" + encodeURIComponent(accountId) : ""));
      setBackDepth(depth);
    }
    navigation.current = {view: destination, accountId, scroll: 0};
    setView(destination);
    setFocusedCard(accountId);
    setEntryOpen(false);
    setAssistantDraft(null);
    setAccountOpen(false);
    setBriefOpen(false);
    if (destination !== "Transactions") setSearch("");
    setError("");
    setNotice("");
    workspaceScroll().scrollTo({top: 0});
    if (navDrawer) requestAnimationFrame(() => document.querySelector<HTMLElement>("#workspace-heading")?.focus());
  }

  function workspaceScroll() {
    const content = document.querySelector<HTMLElement>(".workspace > .content");
    return content && getComputedStyle(content).overflowY === "auto" ? content : document.documentElement;
  }

  function closeNavigation() {
    setNavDrawer(false);
    requestAnimationFrame(() => navOpener.current?.focus());
  }

  function goBack() {
    if (activeDraft) {setAssistantDraft(null);setError("");return;}
    if (entryOpen) {setEntryOpen(false);return;}
    if (backDepth > 0) {window.history.back();return;}
    if (!confirmLeavingSettings()) return;
    const previous = previousRoutes.current.pop() ?? {view: "Overview" as View, accountId: "", scroll: 0};
    navigation.current = previous;
    setBackDepth(previousRoutes.current.length);
    setView(previous.view);
    setFocusedCard(previous.accountId);
    setError("");setNotice("");
    requestAnimationFrame(() => workspaceScroll().scrollTo({top: previous.scroll}));
  }

  const lock = () => lockWorkspace(false);
  function lockWorkspace(fromBroadcast = false) {
    if (demoMode) {window.location.reload();return;}
    if (!fromBroadcast) lockChannel.current?.postMessage({type: "lock"});
    void forgetSession().catch(() => {});
    window.history.replaceState({atlas: true}, "", "#/overview");
    setNavDrawer(false);
    navigation.current = {view: "Overview", accountId: "", scroll: 0};
    previousRoutes.current = [];
    setBackDepth(0);
    sessionGeneration.current++;
    restoreRequested.current = false;
    activeSession.current = null;
    setSession(null);
    setSearch("");
    setNotice("");
    setError("");
    setView("Overview");
    setEntryOpen(false);
    setAssistantDraft(null);
    setAccountOpen(false);setCommandOpen(false);setBriefOpen(false);
    setAccountEdit(null);setBalanceAccount(null);
    readVault().then(setExisting).catch(() => setError("Could not refresh the local vault."));
  }

  if (!session) return <Welcome checking={existing === undefined} existing={Boolean(existing)}
    remoteVault={Boolean(welcomeHead)} connected={welcomeConnected === true} cloudEmail={cloudIdentity?.email} cloudAvailable={cloudConfigured}
    checkingCloud={welcomeConnected === null}
    desktop={desktop} busy={busy} error={error} hasPasskey={hasPasskey} hasRecovery={hasRecovery} lockoutUntil={lockoutUntil}
    connect={() => void connectWelcome()} disconnect={() => void disconnectWelcome()}
    unlockPasskey={() => void unlockPasskeyAction()} unlockRecovery={unlockRecoveryAction} submit={unlock} />;

  const { ledger } = session;
  const asOf = clockDay;
  const featureProps: FeatureProps = {ledger, month, asOf, save: (command, checkpoint, prepare) => save(command, false, checkpoint, prepare), busy, error};
  const period = view === "Overview" || view === "Payment calendar" ? displayPeriod(ledger, month, asOf) : reportPeriod(ledger, month);
  const customization = row(ledger.settings.uiCustomization);
  const placement = field(customization, "navPlacement") || "left";
  const hasSidebar = ["left", "right", "compact"].includes(placement);
  const collapsed = hasSidebar && (customization.sidebarCollapsed === true || placement === "compact" && customization.sidebarCollapsed !== false);
  const reduceMotion = row(ledger.settings.appearance).reduceMotion === true || systemReducedMotion === true;
  const privacy = row(ledger.settings.appearance).private === true;
  const reviewAssistantDraft = (draft: AssistantDraft) => {
    if (!activeSession.current || renderGeneration !== sessionGeneration.current || busyRef.current || privacy || activeDraft) return false;
    setError("");setNotice("");
    setAssistantDraft({draft, generation: renderGeneration});
    return true;
  };
  const closeEntry = () => {setEntryOpen(false);setAssistantDraft(null);setError("");};
  const deviceProps = {vaultKey:session.key, scope:base64(session.envelope.salt)};
  const availableViews = orderedViews(ledger);
  const openDocuments = () => navigate("Documents");
  const openImport = () => navigate("Reconciliation");
  const openBrief = () => {setNavDrawer(false);setError("");setBriefOpen(true);};
  const quickEntry = () => {
    setError("");
    if (ledger.accounts.length) setEntryOpen(true);
    else {navigate("Accounts");setAccountOpen(true);}
  };
  const showPeriod = !["Data & settings", "Documents", "Accounts", "Assistant", "Tax", "Investments", "Vehicles", "Receipts", "Cashback", "Reconciliation"].includes(view);
  const darkTheme = selectedTheme === "dark";
  const firstRun = !ledger.accounts.length && !ledger.transactions.length && !ledger.loans.length && !rows(ledger.settings.servicePlans).length && !rows(ledger.goals).length && !rows(ledger.settings.investments).length && !Number(settingsV6(ledger).otherAssets);
  const settings = settingsV6(ledger);
  return <UiProvider><div className="workspace" data-view={viewIds[view]} data-nav={placement === "compact" ? "left" : placement} data-collapsed={collapsed} data-motion={reduceMotion ? "reduced" : "full"} data-theme={darkTheme ? "dark" : "light"} data-private={row(ledger.settings.appearance).private === true}>
    <WorkspaceAtmosphere reduced={reduceMotion} />
    <Sidebar available={availableViews} view={view} collapsed={collapsed} hasSidebar={hasSidebar} busy={busy} drawer={navDrawer} privacy={privacy}
      navigate={navigate} close={closeNavigation} lock={lock} brief={openBrief} toggle={() => void save(s => ({...s,
        settings: {...s.settings, uiCustomization: {...row(s.settings.uiCustomization), sidebarCollapsed: !collapsed}}}))} />
    <main className="content" inert={navDrawer}>
      <a className="skip-link" href="#workspace-heading">Skip to main content</a>
      <header className="topbar">
        <div className="topbar-leading">
        <button className="back-button" aria-label="Go back" title="Back to the previous section" disabled={!entryOpen && backDepth === 0 && view === "Overview"} onClick={goBack}><Icon name="left" /><span>Back</span></button>
        <button type="button" className="atlas-search-trigger" aria-label="Search workspace" aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog" onClick={() => setCommandOpen(true)}>
          <Icon name="search" /><span>{view === "Transactions" && search ? search : "Search workspace"}</span><kbd>{typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
        </button></div>
        <div className="topbar-actions">{showPeriod && <PeriodPicker key={view} label={monthLabel(month)}>
        <div className="period-control"><button type="button" aria-label="Previous period" onClick={() => setMonth(monthShift(month, -1))}><Icon name="left" /></button>
          <strong>{monthLabel(month)}</strong><button type="button" aria-label="Next period" onClick={() => setMonth(monthShift(month, 1))}><Icon name="right" /></button>
          </div><button type="button" className="quiet" onClick={() => setMonth(currentMonth(ledger, asOf))}><Icon name="refresh" /><span>Current period</span></button></PeriodPicker>}
        {!privacy && !demoMode && <div className="atlas-assistant-slot" ref={setAssistantMount} />}
        {!privacy && <button className="icon-button atlas-bell" aria-label="Reminders and suggestions" aria-haspopup="dialog" onClick={openBrief}><Icon name="bell" /></button>}
        <button className="icon-button" aria-label={darkTheme ? "Switch to light theme" : "Switch to dark theme"} title={darkTheme ? "Switch to light theme" : "Switch to dark theme"}
          disabled={busy} onClick={() => {void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), theme: darkTheme ? "light" : "dark"}}}));}}><Icon name={darkTheme ? "sun" : "moon"} /></button>
        <button className="icon-button" aria-label={row(ledger.settings.appearance).private ? "Show amounts" : "Hide amounts"} aria-pressed={row(ledger.settings.appearance).private === true}
          disabled={busy} onClick={() => {setSearch("");void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), private: !row(s.settings.appearance).private}}}));}}><Icon name={privacy ? "eyeOff" : "eye"} /></button>
        <button className="icon-button" aria-label="Settings" title="Settings" aria-current={view === "Data & settings" ? "page" : undefined} onClick={() => navigate("Data & settings")}><Icon name="settings" /></button>
        </div>
      </header>
      <div className={view === "Assistant" ? "sr-only" : "page-title atlas-content-enter"} key={view}><div><h1 id="workspace-heading" tabIndex={-1}>{view === "Overview" ? "Dashboard" : view === "Data & settings" ? "Settings" : view}</h1>
        {showPeriod && <p className="muted">{period.basis} · {formatDate(period.start)} to {formatDate(period.end)}</p>}</div>
        {!privacy && ["Overview", "Transactions", "Accounts", "Daily hub", "Card statements"].includes(view) && !(view === "Overview" && firstRun) && <div className="atlas-page-actions">
          {view === "Overview" && <button type="button" className="atlas-hero-import" aria-label="Import statement" title="Import statement" onClick={openImport}><Icon name="file" /><span>Import statement</span></button>}
          {view !== "Accounts" && <button className="primary atlas-quick-add" disabled={busy} aria-label={ledger.accounts.length ? "+ New transaction" : "Set up an account"} onClick={quickEntry}>
            <Icon name="plus" /><span>{ledger.accounts.length ? "New transaction" : "Set up an account"}</span></button>}
          {view === "Accounts" && <button className="primary atlas-quick-add" disabled={busy} aria-label="+ Add account" onClick={() => {setError("");setAccountOpen(true);}}><Icon name="plus" /><span>Add account</span></button>}
        </div>}</div>
      {demoMode && <aside className="atlas-demo-notice" aria-label="Demo instructions"><span className="atlas-demo-badge"><Icon name="sparkle" /><strong>Fictional demo workspace</strong></span><span>Explore the real screens and add sample transactions. Changes stay in this browser. Do not enter real financial information. Reset restores the ledger; clear this site's browser data to remove demo documents.</span><button type="button" disabled={busy} onClick={() => {if (window.confirm("Reset the sample ledger? Your demo edits will be replaced. Documents stay on this device.")) void save(() => demoLedger(),true);}}><Icon name="refresh" /><span>Reset sample ledger</span></button></aside>}
      {!privacy && <SectionNav ledger={ledger} view={view} navigate={navigate} />}
      {!privacy && !["Data & settings", "Transactions", "Payment calendar", "Accounts", "Documents", "Reconciliation", "Monthly budget", "Receipts", "Card statements"].includes(view) && <PageBrief ledger={ledger} view={view} month={month} asOf={asOf} target={focusedCard} allowAssistant={!demoMode} />}
      {error && !entryOpen && !accountOpen && !briefOpen && <p className="error" role="alert">{privacy ? "The action could not be completed. Show amounts to see details." : error}</p>}
      <AnimatePresence>{notice && !privacy && <DynamicIsland key={notice} reduced={reduceMotion}>
        <SaveStatus message={notice} reduced={reduceMotion} /></DynamicIsland>}</AnimatePresence>
      <div className="atlas-dashboard-wrap" hidden={view !== "Overview"}><ViewStage viewKey="overview" reduced={reduceMotion}><Overview ledger={ledger} month={month} asOf={asOf} privacy={privacy} navigate={navigate} onImport={openImport} onSetup={quickEntry} firstRun={firstRun}
        onRestore={demoMode ? undefined : () => {restoreRequested.current = true;navigate("Data & settings", "security");}}
        documentReview={view === "Overview" && !privacy && <StatementQueue {...deviceProps} ledger={ledger} onOpen={id => navigate("Documents", id)} />} attention={
        <AttentionPanel {...featureProps} visible={view === "Overview"} open={briefOpen} onOpen={openBrief} onClose={() => setBriefOpen(false)}
          privacy={privacy} cloudMount={cloudMount}
          envelope={session.envelope} vaultKey={session.key} navigate={navigate} restore={restoreCloud} reissue={reissueCloudRevision} />
      } /></ViewStage></div>
      {privacy ? view !== "Overview" && view !== "Assistant" && <section className="panel">
        <h2>Workspace details are hidden</h2><p>Use Show amounts in the toolbar to view details, or lock the workspace to end the session.</p>
      </section> : <ViewStage viewKey={view} reduced={reduceMotion} className="atlas-view-stage">
      {view === "Transactions" && <div className="stack">
        <LedgerHistory key={search} {...featureProps} search={search} clearSearch={() => setSearch("")} openReceipts={() => navigate("Receipts")} />
        <details className="settings-disclosure atlas-tools"><summary>Categories and templates <Icon name="down" /></summary><SettingsExtras {...featureProps} section="tools" envelope={session.envelope} /></details>
      </div>}
      {view === "Accounts" && <div className="stack">
        <Section title="Banks, cash & cards"><p className="muted">Balances recorded as of {formatDate(asOf)}</p><div className="account-grid">{ledger.accounts.map(account =>
          <AccountCard key={account.id} account={account} ledger={ledger} asOf={asOf} amount={balance(ledger, account, asOf)}
            edit={() => setAccountEdit(account)} confirm={() => setBalanceAccount(account)} statements={() => navigate("Card statements", account.id)} />)}</div>
          {!ledger.accounts.length && <p className="muted">Add your first bank, cash or credit account to track its balance.</p>}</Section>
      </div>}
      {view === "Card statements" && <StatementsView key={focusedCard} {...featureProps} focusedCard={focusedCard} onImport={account => navigate("Reconciliation", account)} />}
      {view === "Daily hub" && <DailyView {...featureProps} />}
      {view === "Bills & policies" && <div className="stack"><BillsView {...featureProps} />{!demoMode && <PolicyResearch {...deviceProps} />}</div>}
      {view === "EMIs & recoveries" && <EmiView {...featureProps} />}
      {view === "Monthly budget" && <BudgetView {...featureProps} />}
      {view === "Payment calendar" && <CalendarView {...featureProps} />}
      {view === "Salary & transfers" && <SalaryView {...featureProps} />}
      {view === "Goals" && <GoalsView {...featureProps} />}
      {view === "12-month plan" && <ForecastView {...featureProps} />}
      {view === "Insights" && <InsightsView {...featureProps} />}
      {view === "Debt & credit" && <DebtView {...featureProps} />}
      {view === "Reconciliation" && <>
        <StatementQueue {...deviceProps} ledger={ledger} onOpen={id => navigate("Documents", id)} />
        <ReconcileView key={focusedCard} {...featureProps} {...deviceProps} initialAccount={focusedCard} /><details className="settings-disclosure atlas-tools"><summary>Statement automation <Icon name="down" /></summary><AutomationSettings {...featureProps} /></details></>}
      {view === "Cashback" && <RewardsView {...featureProps} />}
      {view === "Receipts" && <ReceiptsView {...featureProps} />}
      {view === "Monthly report" && <><ReportView {...featureProps} /><div className="atlas-report-exports"><SettingsExtras {...featureProps} section="exports" envelope={session.envelope} /></div></>}
      {view === "Documents" && <DocumentsView key={focusedCard} {...featureProps} {...deviceProps} initialDocument={focusedCard} />}
      {view === "Tax" && <TaxView {...featureProps} {...deviceProps} openDocuments={openDocuments} />}
      {view === "Investments" && <InvestmentsView {...featureProps} openDocuments={openDocuments} />}
      {view === "Vehicles" && <VehiclesView {...featureProps} />}
      {view === "Data & settings" && <SettingsLayout selected={settingsSection} demo={demoMode}
        summaries={{
          preferences: (preferenceTheme === "system" ? "System" : darkTheme ? "Dark" : "Light") + " · " + (row(ledger.settings.reportingPeriod).mode === "salary" ? "Salary cycle" : "Calendar month"),
          security: settings.idleLockMinutes ? "Lock after " + settings.idleLockMinutes + " min" : "Auto-lock off",
          reminders: settings.reminders === false ? "Due reminders off" : "Due reminders on",
          assistant: "Chat and data sharing"
        }}
        onSelect={section => {
          if (section !== "security" && document.querySelector('form[data-draft="lock"][data-dirty]') &&
              !window.confirm("Discard unsaved lock settings?")) return;
          setSettingsSection(section);setNotice("");setError("");
          window.history.replaceState(window.history.state, "", "#/settings/" + section);
        }}>
        <div id="settings-preferences" hidden={settingsSection !== "preferences"}>
          <SettingsExtras key={renderGeneration} {...featureProps} section="preferences" envelope={session.envelope} />
        </div>
        {!demoMode && settingsSection === "security" && <div id="settings-security">
          <SettingsExtras {...featureProps} section="security" envelope={session.envelope} rekeyPassphrase={rekeyPassphraseAction} />
          <BackupPanel focusRestore={element => {
            if (!element || !restoreRequested.current) return;
            restoreRequested.current = false;
            element.open = true;
            requestAnimationFrame(() => element.querySelector("select")?.focus());
          }} envelope={session.envelope} vaultKey={session.key} busy={busy} asOf={asOf}
            replace={next => save(() => next, true)} />
          {cloudConfigured && <div ref={setCloudMount} />}
        </div>}
        {settingsSection === "reminders" && <div id="settings-reminders"><SettingsExtras {...featureProps} section="reminders" envelope={session.envelope} /></div>}
        {!demoMode && settingsSection === "assistant" && <div id="settings-assistant"><AssistantSettings {...featureProps} /></div>}
      </SettingsLayout>}
      {balanceAccount && <Editor title={"Confirm balance · " + balanceAccount.name} {...featureProps}
        close={() => setBalanceAccount(null)} submit="Confirm balance"
        onSave={data => save(s => reconcileBalance(s, balanceAccount.id, amount(data, "balance"), value(data, "date"), asOf), false, true)}>
        <BalanceFields ledger={ledger} account={balanceAccount} asOf={asOf} />
      </Editor>}
      {accountEdit && <Editor title={"Edit account · " + accountEdit.name} {...featureProps} close={() => setAccountEdit(null)}
        onSave={data => save(s => {
          const old = s.accounts.find(a => a.id === accountEdit.id)!;
          const next = {...s, accounts: s.accounts.map(a => a.id === old.id ? {...a, name: value(data, "name"),
            ...(old.type !== "cash" ? {institution: value(data, "institution")} : {}),
            ...(old.type !== "cash" ? {messageEnding: value(data, "messageEnding")} : {}),
            ...(old.type === "credit" ? {network: value(data, "network"), limit: amount(data, "limit"), statementDay: Number(value(data, "statementDay")), dueDay: Number(value(data, "dueDay")), dueOffset: Number(value(data, "dueOffset"))} : {})} : a)};
          return next;
        })}><Input name="name" label="Account name" initial={accountEdit.name} maxLength={100} />
        {accountEdit.type !== "cash" && <Select name="institution" label="Bank or issuer" initial={field(accountEdit, "institution")} options={institutionOptions} required={false} placeholder="Detect from account name" />}
        {accountEdit.type !== "cash" && <label>Last four digits for message matching<input name="messageEnding" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={field(accountEdit, "messageEnding")} /></label>}
        {accountEdit.type === "credit" && <><Select name="network" label="Card network" initial={field(accountEdit, "network")} options={networkOptions} required={false} placeholder="Detect from card name" /><Input name="limit" label="Credit limit ₹" initial={Number(accountEdit.limit) || 0} />
          <Input name="statementDay" label="Statement day" type="number" min={1} max={31} initial={Number(accountEdit.statementDay) || 15} />
          <Input name="dueDay" label="Due day" type="number" min={1} max={31} initial={Number(accountEdit.dueDay) || 5} />
          <Select name="dueOffset" label="Due month" initial={Number(accountEdit.dueOffset ?? 1)} options={[{id: "0", name: "Same month"}, {id: "1", name: "Following month"}]} /></>}
        <p className="editor-note">The balance confirmation records a dated checkpoint. Previous transactions and their original amounts remain in history.</p>
        <button type="button" disabled={busy} onClick={async () => {
          if (await save(s => removeUnusedAccount(s, accountEdit.id), false, true)) setAccountEdit(null);
        }}>Remove unused account</button>
      </Editor>}
      </ViewStage>}
      {!privacy && (entryOpen || activeDraft?.kind === "transaction") && !accountOpen && <Editor
        title={activeDraft?.kind === "transaction" ? "Review transaction" : "New transaction"} close={closeEntry} busy={busy}
        className="atlas-quick-dialog" initialFocus='[name="amount"]'>
        <TransactionForm {...featureProps} close={closeEntry} onImport={openImport}
          draft={activeDraft?.kind === "transaction" ? activeDraft : undefined}
          onRecorded={activeDraft?.kind === "transaction" ? () => setNotice("Transaction recorded.") : undefined} />
      </Editor>}
      {!privacy && activeDraft?.kind === "reminder" && <Editor title="Review reminder" close={closeEntry} busy={busy} error={error}
        submit="Save reminder" initialFocus='[name="reminderTitle"]' onSave={async data => {
          const saved = await save(current => addReminder(current, value(data, "reminderTitle"), value(data, "reminderDate"), asOf));
          if (saved) setNotice("Reminder saved in Atlas Brief.");
          return saved;
        }}>
        <Input name="reminderTitle" label="Remind me to" initial={activeDraft.title} maxLength={120} />
        <Input name="reminderDate" label="On" type="date" initial={activeDraft.date} min={asOf} />
      </Editor>}
      {!privacy && accountOpen && <Editor title="Add an account" close={() => {setAccountOpen(false);setError("");}} busy={busy}
        className="atlas-quick-dialog" initialFocus='[name="name"]'>
        <AccountForm {...featureProps} close={() => {setAccountOpen(false);setError("");}} />
      </Editor>}
      {commandOpen && <CommandMenu ledger={ledger} privacy={privacy} query={view === "Transactions" ? search : ""} close={() => setCommandOpen(false)}
        navigate={view => {setSearch("");navigate(view);}} search={query => {navigate("Transactions");setSearch(query);}}
        add={quickEntry} brief={openBrief} />}
      {!demoMode && <Assistant key={deviceProps.scope} {...featureProps} {...deviceProps} view={view} target={focusedCard} launcher={assistantMount}
        privacy={privacy} navigate={navigate} onDraft={reviewAssistantDraft} renderDocuments={onReference => view === "Documents" || view === "Reconciliation" ?
          <p>Open the full Assistant to reference an extracted document.</p> : <DocumentsView {...featureProps} {...deviceProps} onReference={onReference} />} />}
    </main>
    <MobileDock available={availableViews} view={view} drawer={navDrawer} privacy={privacy} busy={busy} navigate={destination => {
      navigate(destination);
      requestAnimationFrame(() => document.getElementById("workspace-heading")?.focus({preventScroll: true}));
    }}
      action={privacy ? () => setCommandOpen(true) : quickEntry}
      browse={trigger => {navOpener.current = trigger;setNavDrawer(true);}} />
  </div></UiProvider>;
}

