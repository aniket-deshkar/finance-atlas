"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addAccount, amountFromInput, balance, blank, currentMonth, displayPeriod, field,
  kinds, money, monthLabel, monthShift, reportPeriod, row, rows, statementAmounts, today, validDate,
  type Account, type EntryKind, type Ledger, type PlaceLocation
} from "../lib/ledger";
import { clearUnlockGuard, decryptVault, deriveKey, forgetSession, hasPinSlot, hasRecoverySlot, installVault, preference, readUnlockGuard, readVault, recordUnlockFailure, rekeyVaultPassphrase, rememberSession, rememberSessionKey, resumeSession, saveSnapshot, saveVault, unlockWithPin, unlockWithRecoveryKey, unwrapRecoveryShare, type Envelope } from "../lib/vault";
import { cloudConfigured, cloudConnected, connectCloud, disconnectCloud, getCloudUser, restoreCloudConnection, resumeWebCloudSignIn, watchCloudConnection, type CloudIdentity } from "../lib/cloud";
import { getEnrolledPasskeys, unlockWithPasskey } from "../lib/passkey";
import { claimCloudRecoverySlot, deleteCloudRecoverySlot, fetchSnapshot, readCloudRecoveryStatus, readHead, type CloudHead } from "../lib/cloud-sync";
import { readAppsScriptConfig, readLatestAppsScriptConfig, removeAppsScriptConfig, requestAppsScriptOtp, revokeAppsScriptRecovery, verifyAppsScriptOtp, type AppsScriptRecoveryConfig } from "../lib/apps-script-otp";
import { AttentionPanel } from "./attention";
import { useVaultLock } from "./use-vault-lock";
import {addReminder, personalReminders, snoozedAttention} from "../lib/attention";
import type {AssistantDraft, TransactionDraft} from "../lib/assistant-actions";
import {collectionTag} from "../lib/finance-answers";
import {linkTransactionToVehicle, vehicleExpenseClassifications, workspaceRows} from "../lib/assets";
import { Icon } from "./icons";
import { Overview } from "./overview";
import {orderedViews, views, viewIds, viewTones, type View} from "../lib/navigation";
import {CommandMenu, MobileDock, PeriodPicker, SectionNav, Sidebar} from "./shell";
import { accountUsageSummary, cardUsage, deleteAccount, enforceHistory, matchRecordedBills, obligations, reconcileBalance, saveTransaction, settingsV6, validateFinance } from "../lib/finance";
import { base64 } from "../lib/files";
import {desktopInvoke, isDesktop} from "../lib/desktop";
import { BillsView, BudgetView, CalendarView, DailyView, EmiView, ForecastView, GoalsView, SalaryView } from "./planning";
import { BalanceFields, DebtView, InsightsView, ReceiptsView, ReconcileView, RewardsView, SettingsExtras } from "./records";
import { StatementsView } from "./statements";
import { amount, DateField, Editor, Input, Select, UpcomingChooser, value, type FeatureProps } from "./feature-ui";
import { LedgerHistory } from "./transactions";
import { AlertReview } from "./alert-review";
import type { AlertSuggestion } from "../lib/alert-parser";
import {isAndroid} from "../lib/android";
import {matchingMessageAccount, recordedMessageFingerprints, recordMessage, type MessageDraft} from "../lib/message-import";
import {UiProvider} from "./ui-provider";
import {Welcome} from "./welcome";
import {BackupPanel} from "./backup-panel";
import {GmailAutopilotPanel} from "./gmail-queue";
import {IntegrationSettings} from "./integration-settings";
import {PlaceLookupControl} from "./spend-map";
import {withRememberedPlace} from "../lib/google-maps";
import {SettingsLayout, settingsGroup, type SettingsGroup} from "./settings";
import {
  exportLedgerToGoogleSheet, exportReportToGoogleDoc, googleWorkspaceAvailable, googleWorkspaceStatus,
  syncFollowupsToGoogleTasks, syncLedgerToGoogleCalendar, uploadDriveBackup, type DriveBackupLocation
} from "../lib/google-workspace";
import {gmailReviewQueue} from "../lib/gmail-autopilot";
import {syncGmailAutopilot} from "../lib/gmail-sync-runner";
import {collectPushReminderSchedules, selectDuePushSchedules, syncRemotePushSchedules} from "../lib/push-notifications";
import {fetchRemoteFeatureFlags, initFirebasePerformance} from "../lib/firebase-enhancements";
import {serializeEnvelope} from "../lib/vault";
import {PageBrief} from "./page-brief";
import {WorkspaceAtmosphere} from "./workspace-atmosphere";
import {AnimatePresence, useReducedMotion} from "motion/react";
import {SaveStatus} from "./save-status";
import {DynamicIsland} from "./dynamic-island";
import {DisclosureDrawer, ViewStage} from "./motion-primitives";
import {SlidingTabs} from "./components-21st";
import {AccountCard, BankCardPreview, CreditCardsOverview, InstitutionMark, institutionOptions, networkOptions} from "./accounts";
import {ThreeCardInspector} from "./editions-scene";
import {QuickAddDrawer, RecentChangesDrawer} from "./quick-add";
import {reconciliationAge} from "../lib/intelligence";
import {StatementQueue} from "./document-index";
import {InvestmentsView, PolicyResearch, TaxView, VehiclesView} from "./assets";
import {demoLedger} from "../lib/demo";

const loading = () => <p className="muted" role="status">Loading…</p>;
const DocumentsView = dynamic(() => import("./documents").then(module => module.DocumentsView), {loading});
const AutomationSettings = dynamic(() => import("./documents").then(module => module.AutomationSettings), {loading});
const ReportView = dynamic(() => import("./monthly-report").then(module => module.ReportView), {loading});
const Assistant = dynamic(() => import("./assistant").then(module => module.Assistant));
const AssistantSettings = dynamic(() => import("./assistant").then(module => module.AssistantSettings), {loading});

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
  const [previewName, setPreviewName] = useState("");
  const [previewInstitution, setPreviewInstitution] = useState("");
  const [previewNetwork, setPreviewNetwork] = useState("");
  const [previewEnding, setPreviewEnding] = useState("");
  const [previewOpening, setPreviewOpening] = useState("0");
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const parsedOpening = (() => {
    const clean = Number(previewOpening.replace(/,/g, ""));
    return Number.isFinite(clean) ? Math.round(clean * 100) : 0;
  })();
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
    <div className="atlas-span">
      <BankCardPreview
        account={{
          name: previewName,
          type,
          institution: type === "cash" ? "" : previewInstitution,
          network: type === "credit" ? previewNetwork : "",
          messageEnding: type === "cash" ? "" : previewEnding,
        }}
        balanceText={money(parsedOpening)}
        subtitle={type === "credit" ? "Opening balance" : "Opening amount"}
      />
    </div>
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
    <label className="atlas-span">Account name<input name="name" required maxLength={100} value={previewName} onChange={event => setPreviewName(event.target.value)}
      placeholder={type === "credit" ? "e.g. HDFC Regalia or Axis Ace" : type === "cash" ? "e.g. Wallet Cash" : "e.g. HDFC Savings"} /></label>
    <label>Opening amount ₹<input name="opening" inputMode="decimal" value={previewOpening} onChange={event => setPreviewOpening(event.target.value)} placeholder="0.00" /></label>
    <DateField name="date" label="Opening date" initial={asOf} max={asOf} />
    {type !== "cash" && <>
      <label>Bank or issuer<select name="institution" value={previewInstitution} onChange={event => setPreviewInstitution(event.target.value)}>
        <option value="">Detect from account name</option>{institutionOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select></label>
      <label>Last 4 digits (optional)<input name="messageEnding" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={previewEnding}
        onChange={event => setPreviewEnding(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="e.g. 4821" /></label>
    </>}
    <div className="atlas-span"><DisclosureDrawer open={type === "credit"} reduced={reduced}>
      <div className="atlas-account-details atlas-credit-grid">
        <label>Card network<select name="network" value={previewNetwork} onChange={event => setPreviewNetwork(event.target.value)}>
          <option value="">Detect from card name</option>{networkOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>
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
  const [place, setPlace] = useState<PlaceLocation | null>(null);
  const [lookupQuery, setLookupQuery] = useState(draft?.note ?? "");
  const noteInputRef = useRef<HTMLInputElement>(null);
  const categorySelectRef = useRef<HTMLSelectElement>(null);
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
  const pickedCard = type === "expense" ? ledger.accounts.find(a => a.id === source && a.type === "credit") : undefined;
  const pickedCardUsage = pickedCard ? cardUsage(ledger, pickedCard, asOf) : null;
  const pickedCardBank = pickedCard ? field(pickedCard, "institution") || pickedCard.name : "";
  const matchedCashbackRule = pickedCard && pickedCardBank ? rows(settingsV6(ledger).cashback).find(r => field(r, "note").toLowerCase().includes(pickedCardBank.toLowerCase())) : undefined;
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
    {alert && <p className="editor-note">Check the fields from your alert.{alert.accountHint && " Account ending " + alert.accountHint + "."}{alert.referenceId && " Ref " + alert.referenceId + "."}{message?.needsTypeReview && " Choose a type for the transfer or repayment."}{message?.dateFromInbox && " The suggested date is when the SMS arrived."}</p>}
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
        const txId = crypto.randomUUID();
        const vehicleId = (type === "expense" || type === "refund") ? value(data, "vehicleId") : "";
        const vehicleClass = value(data, "vehicleClassification");
        const odometerKm = Number(value(data, "vehicleOdometer") || 0) || undefined;
        const record = () => {
          const next = saveTransaction(current, {
            id: txId, type, date: value(data, "date") || defaultDate, accountId: value(data, "account"),
            toId: type === "transfer" ? value(data, "destination") : type === "cardPayment" ? destination : "",
            category: ["transfer", "cardPayment"].includes(type) ? "" : value(data, "category"), amount: amount(data, "amount"),
            ...(statement ? {cardStatementId: statement.id} : {}), paymentMode: value(data, "mode") || defaultMode,
            ...(place ? {location: place} : {}),
            ...(value(data, "transactionRef").trim() ? {transactionRef: value(data, "transactionRef").trim().slice(0, 80)} : {}),
            subscription: data.has("subscription"), subscriptionFrequency: value(data, "frequency"), note: value(data, "note"), confirmDuplicate: data.has("confirmDuplicate"),
            person: value(data, "person"), collection: collectionTag(value(data, "collection"))
          }, asOf);
          const withEntry = vehicleId ? linkTransactionToVehicle(next, {transactionId: txId, vehicleId, classification: vehicleClass, odometerKm}) : next;
          return place ? withRememberedPlace(withEntry, value(data, "note") || place.label, place) : withEntry;
        };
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
      <div className="atlas-span atlas-hero-amount-wrap">
        <span className="atlas-hero-amount-label">Amount</span>
        <label className="atlas-compose-amount"><span className="atlas-currency-prefix" aria-hidden="true">₹</span><input name="amount" placeholder="0.00" inputMode="decimal" defaultValue={alert?.amount || Number(template?.amount) || suggested?.amount || ""} required /></label>
      </div>
      <div className="atlas-span atlas-compose-pair">
        <label>{type === "transfer" || type === "cardPayment" ? "Pay from" : "Account"}<select name="account" required value={source} onChange={event => setSourceAccount(event.target.value)}>
          <option value="">Choose account</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        {type && type !== "transfer" && type !== "cardPayment" ? <label>Category<select ref={categorySelectRef} name="category" required key={draft ? type : undefined}
          defaultValue={suggested ? categories.find(category => category === suggested.category) ?? "" : field(template ?? {}, "category")}>
          {draft && <option value="">Choose category</option>}
          {categories.map(category => <option key={category}>{category}</option>)}</select></label>
        : <DateField name="date" label="Date" initial={defaultDate} />}
      </div>
      {pickedCard && pickedCardUsage && <p className="atlas-card-hint atlas-span" role="status">
        <strong>Best-card hint:</strong> {pickedCard.name} utilisation is {(pickedCardUsage.utilization ?? 0).toFixed(0)}%
        {(pickedCardUsage.utilization ?? 0) >= 50 ? " — above 50%, consider a lower-utilisation card or debit." : " — within healthy range."}
        {matchedCashbackRule && ` Recent reward note: ${field(matchedCashbackRule, "note")}.`}
      </p>}
      {type === "transfer" && <label className="atlas-span">Transfer to<select name="destination" required value={receiving} onChange={event => setTransferDestination(event.target.value)}><option value="">Choose destination</option>
        {transferAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}
      {type === "cardPayment" && <><label>Credit card<select name="repaymentCard" required value={destination} onChange={event => setDestination(event.target.value)}>
        <option value="">Choose credit card</option>
        {ledger.accounts.filter(a => a.type === "credit").map(card => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
        <label>Card statement paid<select key={destination} name="statement" defaultValue=""><option value="">Prepayment / no statement link</option>
          {statements.map(statement => <option key={field(statement, "id")} value={field(statement, "id")}>{formatDate(field(statement, "statementDate"))} · {money(statementAmounts(ledger, statement, asOf).due)} due</option>)}
        </select></label></>}
      <div className="atlas-span atlas-compose-meta-row">
        {type !== "transfer" && type !== "cardPayment" && <DateField name="date" label="Date" initial={defaultDate} />}
        <label className="atlas-transaction-note">Notes <span>(optional)</span><input ref={noteInputRef} name="note" maxLength={1200} defaultValue={suggested?.note ?? field(template ?? {}, "note")} onChange={e => setLookupQuery(e.target.value)} placeholder="Merchant, detail or #tag" /></label>
      </div>
      {type !== "transfer" && type !== "cardPayment" && <div className="atlas-span">
        <PlaceLookupControl
          ledger={ledger}
          query={lookupQuery || noteInputRef.current?.value || ""}
          allowedCategories={categories}
          selected={place}
          disabled={busy}
          onSelect={s => {
            setPlace({placeId: s.placeId, label: s.label, ...(s.address ? {address: s.address} : {}), ...(s.city ? {city: s.city} : {}), ...(s.lat !== undefined ? {lat: s.lat} : {}), ...(s.lng !== undefined ? {lng: s.lng} : {}), ...(s.placeType ? {placeType: s.placeType} : {})});
            setLookupQuery(s.label);
            if (noteInputRef.current) noteInputRef.current.value = s.label;
            if (s.categorySuggestion && categorySelectRef.current) categorySelectRef.current.value = s.categorySuggestion;
          }}
          onClear={() => setPlace(null)}
        />
      </div>}
      <div className="atlas-span atlas-compose-toggles">
        <button type="button" className="atlas-disclosure-toggle" aria-expanded={showPeople} onClick={() => setShowPeople(v => !v)}>
          <Icon name="sliders" /><span>Person &amp; collection</span><Icon name={showPeople ? "up" : "down"} />
        </button>
        <button type="button" className="atlas-disclosure-toggle" aria-expanded={showMeta} onClick={() => setShowMeta(v => !v)}>
          <Icon name="sliders" /><span>Mode &amp; recurring</span><Icon name={showMeta ? "up" : "down"} />
        </button>
      </div>
      <div className="atlas-span" hidden={!showPeople}><DisclosureDrawer open={showPeople} reduced={reduced}>
        <div className="atlas-entry-options"><div className="filter-row">
          <label>Person<input name="person" list="atlas-people-suggestions" maxLength={80} placeholder="Who was it for?" />
            <datalist id="atlas-people-suggestions">
              {[...new Set([
                ...(Array.isArray(row(ledger.settings.integrations).peopleNames) ? (row(ledger.settings.integrations).peopleNames as string[]) : []),
                ...ledger.transactions.map(t => field(t, "person")).filter(Boolean),
              ])].slice(0, 80).map(name => <option key={name} value={name} />)}
            </datalist>
          </label>
          <label>Collection<input name="collection" maxLength={60} placeholder="Trip, birthday, or other event" /></label>
        </div></div>
      </DisclosureDrawer></div>
      <div className="atlas-span" hidden={!showMeta}><DisclosureDrawer open={showMeta} reduced={reduced}>
        <div className="atlas-entry-options"><div className="filter-row">
        <label>Payment mode<select name="mode" defaultValue={message?.paymentMode || "Other"}><option>Other</option><option>UPI</option><option>Bank transfer</option><option>Auto-debit</option><option>Cash</option><option>Credit card</option></select></label>
        <label>Transaction ID / Ref<input name="transactionRef" maxLength={80} defaultValue={message?.referenceId || alert?.referenceId || ""} placeholder="UPI Ref / UTR / RRN" /></label>
        <label className="checkbox"><input name="confirmDuplicate" type="checkbox" />Confirm this is a separate identical entry</label>
        {type === "expense" && <><label className="checkbox"><input name="subscription" type="checkbox" />This expense is a subscription</label>
          <label>Subscription repeat<select name="frequency"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option><option value="d28">Every 28 days</option></select></label></>}
        {(type === "expense" || type === "refund") && workspaceRows(ledger, "vehicles").length > 0 && <>
          <label>Vehicle (optional)<select name="vehicleId" defaultValue=""><option value="">None</option>
            {workspaceRows(ledger, "vehicles").map(v => <option key={field(v, "id")} value={field(v, "id")}>{field(v, "name")}</option>)}</select></label>
          <label>Vehicle cost type<select name="vehicleClassification" defaultValue="Fuel or charging">
            {vehicleExpenseClassifications.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
          <label>Odometer km (optional)<input name="vehicleOdometer" type="number" min={0} /></label>
        </>}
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
  const [passkeyCount, setPasskeyCount] = useState(0);
  const [pinInfo, setPinInfo] = useState<{createdAt: string; remainingAttempts: number} | null>(null);
  const [hasRecovery, setHasRecovery] = useState(false);
  const [hasCloudRecovery, setHasCloudRecovery] = useState(false);
  const [appsScriptConfig, setAppsScriptConfig] = useState<AppsScriptRecoveryConfig | null>(null);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const hasPasskey = passkeyCount > 0;
  const [session, setSession] = useState<Session | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [deviceTheme, setDeviceTheme] = useState<{scope: string; theme: string} | null>(null);
  const [maskOverride, setMaskOverride] = useState<boolean | null>(null);
  const scope = session ? base64(session.envelope.salt) : "";
  const privacy = maskOverride ?? (row(session?.ledger.settings.appearance).private === true);
  const preferenceTheme = deviceTheme && deviceTheme.scope === scope ? deviceTheme.theme : session && row(session.ledger.settings.appearance).theme;
  async function loadTheme(envelope: Envelope) {
    const scope = base64(envelope.salt);
    const theme = await preference<string>("appearance/" + scope).catch(() => undefined);
    return theme && ["system", "light", "dark"].includes(theme) ? {scope, theme} : null;
  }

  function changeTheme(theme: string) {
    setDeviceTheme({scope, theme});
    void preference("appearance/" + scope, theme).catch(() => setError("Theme changed for this session. Could not save it on this device."));
  }

  function togglePrivacy() {
    if (!privacy && !confirmLeavingSettings()) return;
    setSearch("");
    setMaskOverride(!privacy);
  }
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
  function confirmLeavingSettings(next?: SettingsGroup) {
    if (next) {
      const securityDraft = document.querySelector("#settings-security form[data-dirty]");
      return next === "security" || !securityDraft || window.confirm("Discard unsaved security settings or backup inputs?");
    }
    return !document.querySelector("form[data-dirty]") || window.confirm("Discard unsaved settings or backup inputs?");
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
  const [briefMount, setBriefMount] = useState<HTMLDivElement | null>(null);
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
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [undoState, setUndoState] = useState<{previous: Ledger; label: string} | null>(null);
  const undoTimer = useRef<number | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [focusedCard, setFocusedCard] = useState("");
  const navigation = useRef<Route>({view: "Overview", accountId: "", scroll: 0});
  const previousRoutes = useRef<Route[]>([]);
  const [backDepth, setBackDepth] = useState(0);
  const [balanceAccount, setBalanceAccount] = useState<Account | null>(null);
  const [accountEdit, setAccountEdit] = useState<Account | null>(null);
  const [accountDelete, setAccountDelete] = useState<Account | null>(null);
  const [cardInspect3D, setCardInspect3D] = useState<Account | null>(null);
  const [accountFilter, setAccountFilter] = useState<"all" | "credit" | "bank" | "cash" | "stale">("all");
  const busyRef = useRef(false);
  const activeSession = useRef<Session | null>(null);
  const sessionGeneration = useRef(0);
  const renderGeneration = sessionGeneration.current;
  const activeDraft = assistantDraft?.generation === renderGeneration ? assistantDraft.draft : null;
  const idleMinutes = session ? Number(settingsV6(session.ledger).idleLockMinutes) : 0;
  const lockOnHide = session ? settingsV6(session.ledger).lockOnHide === true : false;
  const lockChannel = useVaultLock(Boolean(session), idleMinutes, lockOnHide, lockWorkspace);
  useEffect(() => {
    const restoreRoute = () => {
      const url = new URL(window.location.hash.slice(1) || "/overview", window.location.origin);
      const resolved = url.pathname.startsWith("/settings/") ? "Data & settings" : views.find(item => "/" + viewIds[item] === url.pathname) ?? "Overview";
      const nextSection = resolved === "Data & settings"
        ? settingsGroup(url.pathname.split("/")[2] || url.searchParams.get("account") || "", demoMode)
        : undefined;
      if (!confirmLeavingSettings(nextSection)) {
        const section = document.querySelector(".settings-index [aria-current]")?.getAttribute("data-section") || "preferences";
        window.history.pushState({atlasDepth:(Number(window.history.state?.atlasDepth) || 0) + 1}, "", "#/settings/" + section);
        return;
      }
      if (nextSection) setSettingsSection(nextSection);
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
    if (!session) return;
    void initFirebasePerformance();
    void fetchRemoteFeatureFlags();
  }, [session?.envelope.salt]);
  useEffect(() => {
    if (demoMode || !session || privacy) return;
    let cancelled = false;
    const scope = base64(session.envelope.salt);
    const runHourlyGmail = async () => {
      if (cancelled || !googleWorkspaceStatus()) return;
      const cfg = row(session.ledger.settings.integrations);
      if (cfg.gmailSync === false || cfg.autoGmailSync === false) return;
      try {
        const res = await syncGmailAutopilot({
          ledger: session.ledger,
          asOf: clockDay,
          scope,
          vaultKey: session.key,
          save: (cmd) => save(cmd, false, false),
          signal: AbortSignal.timeout(45_000),
        });
        if (!cancelled && res && !res.skippedCooldown && (res.autoPosted > 0 || res.queuedClarify > 0)) {
          setNotice(`Hourly Gmail sync: ${res.autoPosted} auto-posted, ${res.queuedClarify} awaiting clarification in Reconciliation.`);
        }
      } catch {
        // Silent background hourly failure; manual sync surfaces explicit error.
      }
    };
    void runHourlyGmail();
    const timer = setInterval(() => {void runHourlyGmail();}, 900_000);
    return () => {cancelled = true;clearInterval(timer);};
  }, [demoMode, session?.envelope.revision, privacy, clockDay]);
  useEffect(() => {
    if (!session || !settingsV6(session.ledger).notifications || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let live = true;
    const notify = async () => {
      const day = today(), last = await preference<string>("last-reminder-day");
      if (!live || last === day) return;
      const dailyCfg = settingsV6(session.ledger);
      const schedules = collectPushReminderSchedules(session.ledger, day, {hideAmounts: dailyCfg.hideIcsAmounts === true});
      const dueSchedules = selectDuePushSchedules(schedules, day);
      if (dailyCfg.webPush === true && cloudConnected()) {
        void syncRemotePushSchedules(session.ledger, day).catch(() => {});
      }
      const period = displayPeriod(session.ledger, currentMonth(session.ledger, day), day);
      const snoozed = snoozedAttention(session.ledger, day);
      const hasDue = dailyCfg.reminders !== false && obligations(session.ledger, period.start, day, day)
        .some(item => item.impact === "out" && !snoozed.has("due:" + item.id));
      const hasPersonal = personalReminders(session.ledger).some(item => item.date <= day && !snoozed.has(item.id));
      if (!hasDue && !hasPersonal && !dueSchedules.length) return;
      if (live) {
        const count = dueSchedules.length;
        new Notification(
          count ? `Finance Atlas · ${count} reminder${count === 1 ? "" : "s"} due` : "Finance Atlas reminder",
          {
            body: count
              ? dueSchedules.slice(0, 2).map(s => `${s.title} (${s.dueDate})`).join(" · ")
              : "Open Atlas Brief to review your due payments and reminders.",
            tag: "finance-atlas-dues",
          }
        );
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
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "a") {
        if (!privacy) {event.preventDefault();setQuickAddOpen(true);}
        return;
      }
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
        if (privacy) return;
        event.preventDefault();
        if (session.ledger.accounts.length) setEntryOpen(true);
        else {navigate("Accounts");setAccountOpen(true);}
      }
      if (/^[0-9]$/.test(event.key)) {
        const target = orderedViews(session.ledger)[event.key === "0" ? 9 : Number(event.key) - 1];
        if (target) {event.preventDefault();navigate(target);}
      }
      if (event.key.toLowerCase() === "p") {
        event.preventDefault();togglePrivacy();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [session, privacy]);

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
    let active = true;
    void (async () => {
      if (!scope) {
        const latestScript = await readLatestAppsScriptConfig().catch(() => undefined);
        if (!active) return;
        setPasskeyCount(0);setPinInfo(null);setHasRecovery(false);setHasCloudRecovery(false);
        setAppsScriptConfig(latestScript ?? null);
        return;
      }
      const [pks, pin, rec, guard, scriptCfg, cloudSlot] = await Promise.all([
        getEnrolledPasskeys(scope),
        hasPinSlot(scope),
        hasRecoverySlot(scope),
        readUnlockGuard(),
        readAppsScriptConfig(scope).then(found => found ?? readLatestAppsScriptConfig()),
        welcomeConnected && cloudConfigured ? readCloudRecoveryStatus(AbortSignal.timeout(15_000)).catch(() => null) : Promise.resolve(null),
      ]);
      if (!active) return;
      setPasskeyCount(pks.length);
      setPinInfo(pin ?? null);
      setHasRecovery(Boolean(rec));
      setHasCloudRecovery(Boolean(cloudSlot && cloudSlot.salt === scope));
      setAppsScriptConfig(scriptCfg ?? null);
      setLockoutUntil(guard.lockedUntil > Date.now() ? guard.lockedUntil : 0);
    })().catch(() => {});
    return () => {active = false;};
  }, [demoMode, existing, welcomeHead, welcomeConnected, session]);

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
        const theme = await loadTheme(envelope);
        if (!live) return;
        setDeviceTheme(theme);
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
          const theme = await loadTheme(value);
          if (!live) return;
          setDeviceTheme(theme);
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
    setDeviceTheme(await loadTheme(envelope));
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

  async function unlockPinAction(pin: string) {
    if (busyRef.current || existing === undefined) return;
    const guard = await readUnlockGuard().catch(() => ({failures: 0, lockedUntil: 0}));
    if (guard.lockedUntil > Date.now()) {
      setLockoutUntil(guard.lockedUntil);
      return;
    }
    setError("");
    busyRef.current = true;
    setBusy(true);
    let snapshot: Envelope | null = null;
    try {
      snapshot = existing ?? (welcomeHead ? await fetchSnapshot(welcomeHead, AbortSignal.timeout(45_000)) : null);
      if (!snapshot) throw new Error("No encrypted vault found.");
      const key = await unlockWithPin(snapshot, pin, true);
      const ledger = validateFinance(await decryptVault(snapshot, key), today());
      if (snapshot && !existing) await installVault(snapshot, null);
      await activateUnlocked(key, ledger, snapshot);
    } catch (problem) {
      if (snapshot) {
        const refreshed = await hasPinSlot(base64(snapshot.salt)).catch(() => undefined);
        setPinInfo(refreshed ?? null);
      }
      const nextGuard = await recordUnlockFailure().catch(() => ({failures: 0, lockedUntil: 0}));
      if (nextGuard.lockedUntil > Date.now()) setLockoutUntil(nextGuard.lockedUntil);
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function completeLoginRekey(snapshot: Envelope, unlockedKey: CryptoKey, nextPassphrase: string, successNotice: string) {
    if (!existing) await installVault(snapshot, null);
    const oldScope = base64(snapshot.salt);
    const rotated = await rekeyVaultPassphrase(snapshot, {unlockedKey}, nextPassphrase);
    const ledger = validateFinance(rotated.ledger, today());
    await removeAppsScriptConfig(oldScope).catch(() => {});
    if (welcomeConnected && cloudConfigured) await deleteCloudRecoverySlot().catch(() => {});
    setPasskeyCount(0);
    setPinInfo(null);
    setHasRecovery(false);
    setHasCloudRecovery(false);
    setAppsScriptConfig(null);
    await activateUnlocked(rotated.key, ledger, rotated.envelope, nextPassphrase, successNotice);
  }

  async function unlockRecoveryAction(code: string, nextPassphrase?: string) {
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
      if (nextPassphrase) {
        await completeLoginRekey(snapshot, key, nextPassphrase, "Passphrase reset with your recovery key. Create a fresh backup method in Settings.");
        return;
      }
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

  async function resetWithPasskeyAction(nextPassphrase: string) {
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
      validateFinance(await decryptVault(snapshot, key), today());
      await completeLoginRekey(snapshot, key, nextPassphrase, "Passphrase reset using your passkey. Re-enroll passkeys and recovery methods in Settings.");
    } catch (problem) {
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function resetWithCloudPinAction(recoveryPin: string, nextPassphrase: string) {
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
      const claim = await claimCloudRecoverySlot(AbortSignal.timeout(25_000));
      if (claim.attemptsRemaining === 0) setHasCloudRecovery(false);
      const key = await unwrapRecoveryShare(snapshot, claim.slot, recoveryPin, true);
      validateFinance(await decryptVault(snapshot, key), today());
      await completeLoginRekey(snapshot, key, nextPassphrase, "Passphrase reset using Google Cloud recovery. Re-enroll recovery methods in Settings.");
    } catch (problem) {
      const nextGuard = await recordUnlockFailure().catch(() => ({failures: 0, lockedUntil: 0}));
      if (nextGuard.lockedUntil > Date.now()) setLockoutUntil(nextGuard.lockedUntil);
      setError(describe(problem));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function sendAppsScriptOtpAction(scriptUrl: string) {
    const scopeHint = existing ? base64(existing.salt) : welcomeHead?.salt;
    return requestAppsScriptOtp(scriptUrl, scopeHint);
  }

  async function resetWithAppsScriptOtpAction(scriptUrl: string, otp: string, recoveryPin: string, nextPassphrase: string) {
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
      const scopeHint = base64(snapshot.salt);
      const verified = await verifyAppsScriptOtp(scriptUrl, otp, scopeHint);
      const key = await unwrapRecoveryShare(snapshot, verified.slot, recoveryPin, true);
      validateFinance(await decryptVault(snapshot, key), today());
      await revokeAppsScriptRecovery(scriptUrl, scopeHint).catch(() => {});
      await completeLoginRekey(snapshot, key, nextPassphrase, "Passphrase reset with Email OTP. Re-enroll recovery methods in Settings.");
    } catch (problem) {
      const nextGuard = await recordUnlockFailure().catch(() => ({failures: 0, lockedUntil: 0}));
      if (nextGuard.lockedUntil > Date.now()) setLockoutUntil(nextGuard.lockedUntil);
      setError(describe(problem));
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
      const oldScope = base64(current.envelope.salt);
      const rotated = await rekeyVaultPassphrase(current.envelope, recovery ? {recoveryKey:currentPassphrase} : currentPassphrase, nextPassphrase);
      if (activeSession.current !== current) {setExisting(rotated.envelope); return;}
      const ledger = validateFinance(rotated.ledger, today());
      const updated = {ledger, key: rotated.key, envelope: rotated.envelope};
      if (deviceTheme?.scope === scope) {
        const nextScope = base64(rotated.envelope.salt);
        await preference("appearance/" + nextScope, deviceTheme.theme).catch(() => {});
        if (activeSession.current === current) setDeviceTheme({scope: nextScope, theme: deviceTheme.theme});
      }
      await removeAppsScriptConfig(oldScope).catch(() => {});
      if (cloudConfigured && welcomeConnected) await deleteCloudRecoverySlot().catch(() => {});
      if (keepSession) await rememberSession(nextPassphrase, rotated.envelope.salt, Number(settingsV6(ledger).idleLockMinutes)).catch(() => {});
      if (activeSession.current !== current) {await forgetSession();setExisting(rotated.envelope);return;}
      lockChannel.current?.postMessage({type: "lock"});
      sessionGeneration.current++;
      activeSession.current = updated;
      setSession(updated);
      setExisting(rotated.envelope);
      setPasskeyCount(0);
      setPinInfo(null);
      setHasRecovery(false);
      setHasCloudRecovery(false);
      setAppsScriptConfig(null);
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
      if (activeSession.current !== current || renderGeneration !== sessionGeneration.current) {
        if (!activeSession.current) setExisting(envelope);
        return false;
      }
      if (replacement) sessionGeneration.current++;
      const updated = {...current, ledger, envelope};
      activeSession.current = updated;
      setSession(updated);
      setExisting(envelope);
      if (!replacement && !checkpoint) {
        if (undoTimer.current) window.clearTimeout(undoTimer.current);
        setUndoState({previous: structuredClone(current.ledger), label: "Saved to this device."});
        undoTimer.current = window.setTimeout(() => setUndoState(null), 10_000);
      } else {
        setUndoState(null);
      }
      setNotice("Saved to this device.");
      return true;
    } catch (problem) {
      if (activeSession.current === current) setError(describe(problem));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function restoreCloud(remote: Envelope, expected: string, passphrase: string, signal: AbortSignal) {
    const current = activeSession.current;
    if (!current || current.envelope.revision !== expected || busyRef.current) throw Error("The local vault changed. Review both copies again.");
    if (document.querySelector("form[data-dirty], dialog[open]")) throw Error("Finish your edits before applying the cloud copy.");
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
      const remoteTheme = await loadTheme(remote);
      signal.throwIfAborted();
      if (activeSession.current !== current) throw Error("Unlock the local workspace and try again.");
      if (document.querySelector("form[data-dirty], dialog[open]")) throw Error("Finish your edits before applying the cloud copy.");
      await installVault(remote, expected);
      if (activeSession.current !== current) return;
      sessionGeneration.current++;
      setDeviceTheme(remoteTheme);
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
    const nextSection = settingsGroup(accountId, demoMode);
    if (!confirmLeavingSettings(destination === "Data & settings" ? nextSection : undefined)) return;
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
    if (navDrawer || document.activeElement?.closest("nav, .atlas-sync-status")) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>("#workspace-heading")?.focus({preventScroll:true}));
    }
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
    if (!activeSession.current) return;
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
    setMaskOverride(null);
    setDeviceTheme(null);
    setSession(null);
    setSearch("");
    setNotice("");
    setError("");
    setView("Overview");
    setEntryOpen(false);
    setAssistantDraft(null);
    setAccountOpen(false);setCommandOpen(false);setQuickAddOpen(false);setChangesOpen(false);setBriefOpen(false);setUndoState(null);
    setAccountEdit(null);setBalanceAccount(null);setAccountDelete(null);setCardInspect3D(null);
    // Keep the unlock form unavailable until the latest stored revision has loaded.
    setExisting(undefined);
    readVault().then(setExisting).catch(() => setError("Could not refresh the local vault."));
  }

  if (!session) return <Welcome checking={existing === undefined} existing={Boolean(existing)}
    remoteVault={Boolean(welcomeHead)} connected={welcomeConnected === true} cloudEmail={cloudIdentity?.email} cloudAvailable={cloudConfigured}
    checkingCloud={welcomeConnected === null}
    desktop={desktop} busy={busy} error={error} hasPasskey={hasPasskey} passkeyCount={passkeyCount}
    hasPin={Boolean(pinInfo)} pinRemainingAttempts={pinInfo?.remainingAttempts ?? 5}
    hasRecovery={hasRecovery} hasCloudRecovery={hasCloudRecovery}
    appsScriptUrl={appsScriptConfig?.scriptUrl ?? ""} appsScriptEmail={appsScriptConfig?.emailHint ?? ""}
    lockoutUntil={lockoutUntil}
    connect={() => void connectWelcome()} disconnect={() => void disconnectWelcome()}
    unlockPasskey={() => void unlockPasskeyAction()} unlockPin={unlockPinAction}
    unlockRecovery={unlockRecoveryAction} resetWithPasskey={resetWithPasskeyAction}
    resetWithCloudPin={resetWithCloudPinAction} sendAppsScriptOtp={sendAppsScriptOtpAction}
    resetWithAppsScriptOtp={resetWithAppsScriptOtpAction} submit={unlock} />;

  const { ledger } = session;
  const asOf = clockDay;
  const featureProps: FeatureProps = {ledger, month, asOf, save: (command, checkpoint, prepare) => save(command, false, checkpoint, prepare), busy, error};
  const period = view === "Overview" || view === "Payment calendar" ? displayPeriod(ledger, month, asOf) : reportPeriod(ledger, month);
  const customization = row(ledger.settings.uiCustomization);
  const placement = field(customization, "navPlacement") || "left";
  const hasSidebar = ["left", "right", "compact"].includes(placement);
  const collapsed = hasSidebar && (customization.sidebarCollapsed === true || placement === "compact" && customization.sidebarCollapsed !== false);
  const reduceMotion = row(ledger.settings.appearance).reduceMotion === true || systemReducedMotion === true;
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
  return <UiProvider><div className="workspace" data-view={viewIds[view]} data-view-tone={viewTones[view]} data-nav={placement === "compact" ? "left" : placement} data-collapsed={collapsed} data-motion={reduceMotion ? "reduced" : "full"} data-theme={darkTheme ? "dark" : "light"} data-private={privacy}>
    <WorkspaceAtmosphere reduced={reduceMotion} tone={viewTones[view]} />
    <Sidebar available={availableViews} view={view} collapsed={collapsed} hasSidebar={hasSidebar} busy={busy} drawer={navDrawer} privacy={privacy}
      ledger={ledger}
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
        {!privacy && <button type="button" className="icon-button" aria-label="Quick capture" title="Quick add / receipt scan (Ctrl+Shift+A)" onClick={() => setQuickAddOpen(true)}><Icon name="camera" /></button>}
        {!privacy && <button type="button" className="icon-button" aria-label="Recent workspace changes" title="Recent changes feed" onClick={() => setChangesOpen(true)}><Icon name="clock" /></button>}
        {!privacy && !demoMode && <div className="atlas-assistant-slot" ref={setAssistantMount} />}
        {!privacy && <button className="icon-button atlas-bell" aria-label="Reminders and suggestions" aria-haspopup="dialog" onClick={openBrief}><Icon name="bell" /></button>}
        <button className="icon-button" aria-label={darkTheme ? "Switch to light theme" : "Switch to dark theme"} title={darkTheme ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => changeTheme(darkTheme ? "light" : "dark")}><Icon name={darkTheme ? "sun" : "moon"} /></button>
        <button className="icon-button" aria-label={privacy ? "Show amounts" : "Hide amounts"} aria-pressed={privacy}
          onClick={togglePrivacy}><Icon name={privacy ? "eyeOff" : "eye"} /></button>
        <button className="icon-button atlas-mobile-only-tool" aria-label="Settings" title="Settings" aria-current={view === "Data & settings" ? "page" : undefined} onClick={() => navigate("Data & settings")}><Icon name="settings" /></button>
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
        <div className="atlas-toast-row">
          <SaveStatus message={notice} reduced={reduceMotion} />
          {undoState && <button type="button" className="atlas-undo-btn" disabled={busy} onClick={() => {
            const snap = undoState.previous;
            setUndoState(null);
            if (undoTimer.current) window.clearTimeout(undoTimer.current);
            void save(() => snap, false, true);
          }}><Icon name="undo" /><span>Undo</span></button>}
        </div>
      </DynamicIsland>}</AnimatePresence>
      <AttentionPanel {...featureProps} briefMount={briefMount} open={briefOpen} onOpen={openBrief} onClose={() => setBriefOpen(false)}
        privacy={privacy} cloudMount={cloudMount} envelope={session.envelope} vaultKey={session.key}
        navigate={navigate} restore={restoreCloud} reissue={reissueCloudRevision} />
      {view === "Overview" && <div className="atlas-dashboard-wrap"><ViewStage viewKey="overview" reduced={reduceMotion}>
        <Overview ledger={ledger} month={month} asOf={asOf} privacy={privacy} navigate={navigate} onImport={openImport} onSetup={quickEntry} firstRun={firstRun}
          onRestore={demoMode ? undefined : () => {restoreRequested.current = true;navigate("Data & settings", "security");}}
          documentReview={!privacy && <StatementQueue {...deviceProps} ledger={ledger} onOpen={id => navigate("Documents", id)} />}
          attention={setBriefMount} />
      </ViewStage></div>}
      {privacy ? view !== "Overview" && view !== "Assistant" && <section className="panel">
        <h2>Workspace details are hidden</h2><p>Use Show amounts in the toolbar to view details, or lock the workspace to end the session.</p>
      </section> : <ViewStage viewKey={view} reduced={reduceMotion} className="atlas-view-stage">
      {view === "Transactions" && <div className="stack">
        <LedgerHistory key={search} {...featureProps} search={search} clearSearch={() => setSearch("")} openReceipts={() => navigate("Receipts")} />
        <details className="settings-disclosure atlas-tools"><summary>Categories and templates <Icon name="down" /></summary><SettingsExtras {...featureProps} section="tools" envelope={session.envelope} /></details>
      </div>}
      {view === "Accounts" && (() => {
        const creditCount = ledger.accounts.filter(a => a.type === "credit").length;
        const bankCount = ledger.accounts.filter(a => a.type === "bank").length;
        const cashCount = ledger.accounts.filter(a => a.type === "cash").length;
        const staleCount = ledger.accounts.filter(a => reconciliationAge(ledger, a, asOf).tone !== "fresh").length;
        const shownAccounts = accountFilter === "all" ? ledger.accounts
          : accountFilter === "stale" ? ledger.accounts.filter(a => reconciliationAge(ledger, a, asOf).tone !== "fresh")
          : ledger.accounts.filter(a => a.type === accountFilter);
        return <div className="stack">
          <Section title="Banks, cash & cards" action={
            <SlidingTabs
              variant="neutral"
              label="Filter accounts"
              value={accountFilter}
              reduced={reduceMotion}
              onChange={setAccountFilter}
              items={[
                {id: "all", label: "All", count: ledger.accounts.length},
                {id: "credit", label: "Cards", icon: "card", count: creditCount},
                {id: "bank", label: "Banks", icon: "bank", count: bankCount},
                {id: "cash", label: "Cash", icon: "wallet", count: cashCount},
                ...(staleCount > 0 ? [{id: "stale" as const, label: "Needs confirm", icon: "bell" as const, count: staleCount}] : [])
              ]}
            />
          }>
            <p className="muted">Balances recorded as of {formatDate(asOf)}</p>
            <div className="account-grid">{shownAccounts.map(account =>
              <AccountCard key={account.id} account={account} ledger={ledger} asOf={asOf} amount={balance(ledger, account, asOf)}
                edit={() => setAccountEdit(account)} confirm={() => setBalanceAccount(account)} statements={() => navigate("Card statements", account.id)}
                remove={() => {setError("");setAccountDelete(account);}} />)}</div>
            {!shownAccounts.length && <p className="muted">{ledger.accounts.length ? "No accounts in this category yet." : "Add your first bank, cash or credit account to track its balance."}</p>}
          </Section>
          {(accountFilter === "all" || accountFilter === "credit") && (
            <CreditCardsOverview
              ledger={ledger}
              asOf={asOf}
              onEdit={account => setAccountEdit(account)}
              onConfirm={account => setBalanceAccount(account)}
              onStatements={account => navigate("Card statements", account.id)}
              onDelete={account => {setError("");setAccountDelete(account);}}
              onInspect3D={account => setCardInspect3D(account)}
              onAddCard={() => {setError("");setAccountOpen(true);}}
            />
          )}
        </div>;
      })()}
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
        <GmailAutopilotPanel {...featureProps} {...deviceProps} />
        <StatementQueue {...deviceProps} ledger={ledger} onOpen={id => navigate("Documents", id)} />
        <ReconcileView key={focusedCard} {...featureProps} {...deviceProps} initialAccount={focusedCard} /><details className="settings-disclosure atlas-tools"><summary>Statement automation <Icon name="down" /></summary><AutomationSettings {...featureProps} /></details></>}
      {view === "Cashback" && <RewardsView {...featureProps} />}
      {view === "Receipts" && <ReceiptsView {...featureProps} />}
      {view === "Monthly report" && <ReportView {...featureProps} />}
      {view === "Documents" && <DocumentsView key={focusedCard} {...featureProps} {...deviceProps} initialDocument={focusedCard} />}
      {view === "Tax" && <TaxView {...featureProps} {...deviceProps} openDocuments={openDocuments} />}
      {view === "Investments" && <InvestmentsView {...featureProps} openDocuments={openDocuments} />}
      {view === "Vehicles" && <VehiclesView {...featureProps} />}
      {view === "Data & settings" && <SettingsLayout selected={settingsSection} demo={demoMode} reduced={reduceMotion}
        summaries={{
          preferences: (preferenceTheme === "system" ? "System" : darkTheme ? "Dark" : "Light") + " · " + (row(ledger.settings.reportingPeriod).mode === "salary" ? "Salary cycle" : "Calendar month"),
          security: "Google sign-in · " + (settings.idleLockMinutes ? "Lock after " + settings.idleLockMinutes + " min" : "Auto-lock off"),
          reminders: settings.reminders === false ? "Due reminders off" : "Due reminders on",
          integrations: (() => {
            const clarifyCount = gmailReviewQueue(ledger).filter(i => i.status === "clarify").length;
            return (googleWorkspaceAvailable() ? "Calendar, Tasks, Drive, Gmail, Sheets, Docs" : "Requires cloud build") +
              (clarifyCount ? ` · ${clarifyCount} Gmail clarification(s)` : "");
          })(),
          assistant: "Google AI, models and privacy"
        }}
        onSelect={section => {
          if (!confirmLeavingSettings(section)) return;
          setSettingsSection(section);setNotice("");setError("");
          window.history.replaceState(window.history.state, "", "#/settings/" + section);
        }}>
        <div id="settings-preferences" hidden={settingsSection !== "preferences"}>
          <SettingsExtras key={renderGeneration} {...featureProps} section="preferences" theme={String(preferenceTheme || "light")} changeTheme={changeTheme} envelope={session.envelope} />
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
          <div id="ledger-sync" tabIndex={-1} ref={setCloudMount} />
        </div>}
        {settingsSection === "reminders" && <div id="settings-reminders"><SettingsExtras {...featureProps} section="reminders" envelope={session.envelope} /></div>}
        {!demoMode && settingsSection === "integrations" && <div id="settings-integrations">
          <IntegrationSettings {...featureProps} {...deviceProps} envelope={session.envelope} onOpenSecurity={() => setSettingsSection("security")} onOpenDocuments={() => navigate("Documents")} onOpenReconciliation={() => navigate("Reconciliation")} />
        </div>}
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
        <div className="atlas-danger-zone">
          <div>
            <strong>Remove account</strong>
            <small className="muted">Deletes this account and any entries linked to it.</small>
          </div>
          <button type="button" className="danger" disabled={busy} onClick={() => {
            const target = accountEdit;
            setAccountEdit(null);
            setAccountDelete(target);
          }}><Icon name="trash" /><span>Delete account</span></button>
        </div>
      </Editor>}
      {cardInspect3D && <ThreeCardInspector
        account={cardInspect3D}
        balanceText={money(Math.abs(balance(ledger, cardInspect3D, asOf)))}
        limitText={cardInspect3D.limit ? `${money(cardUsage(ledger, cardInspect3D, asOf).limit)} credit limit` : undefined}
        reduced={reduceMotion}
        close={() => setCardInspect3D(null)}
      />}
      {accountDelete && (() => {
        const usage = accountUsageSummary(ledger, accountDelete.id);
        const linkedParts = [
          usage.transactions ? `${usage.transactions} transaction${usage.transactions === 1 ? "" : "s"}` : "",
          usage.statements ? `${usage.statements} card statement${usage.statements === 1 ? "" : "s"}` : "",
          usage.plans ? `${usage.plans} recurring plan${usage.plans === 1 ? "" : "s"}` : "",
          usage.adjustments ? `${usage.adjustments} balance checkpoint${usage.adjustments === 1 ? "" : "s"}` : "",
        ].filter(Boolean);
        return <Editor title={"Delete " + accountDelete.name + "?"} {...featureProps} close={() => setAccountDelete(null)}
          submit="Delete permanently" onSave={async () => save(s => deleteAccount(s, accountDelete.id), false, true)}>
          <BankCardPreview account={accountDelete} balanceText={money(balance(ledger, accountDelete, asOf))}
            subtitle={accountDelete.type === "credit" ? "Credit card" : accountDelete.type === "cash" ? "Cash wallet" : "Bank account"} />
          <p className="editor-note">
            {linkedParts.length
              ? `This will permanently remove ${accountDelete.name} along with ${linkedParts.join(", ")}. A recovery snapshot is saved before deleting.`
              : `No transactions or plans are linked to ${accountDelete.name}. It can be removed cleanly.`}
          </p>
        </Editor>;
      })()}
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
      {!privacy && activeDraft?.kind === "workspace" && (() => {
        const integrationsCfg = row(ledger.settings.integrations);
        const actionsEnabled = integrationsCfg.assistantActions !== false;
        const workspaceReady = googleWorkspaceAvailable() && actionsEnabled;
        const actionLabels = {
          calendarSync: "Sync to Google Calendar",
          tasksSync: "Sync to Google Tasks",
          sheetsExport: "Export Google Sheet",
          docsExport: "Export Google Doc",
          driveBackup: "Back up to Google Drive",
          gmailScan: "Scan Gmail alerts",
        } as const;
        return <Editor title="Approve Google Workspace action" close={closeEntry} busy={busy} error={error}
          submit={actionLabels[activeDraft.action]} onSave={async () => {
            if (!googleWorkspaceAvailable()) {
              setError("Google Workspace integrations require a cloud-configured build.");
              return false;
            }
            if (!actionsEnabled) {
              setError("Workspace assistant actions are disabled in Data & settings -> Integrations.");
              return false;
            }
            try {
              const signal = AbortSignal.timeout(45_000);
              const hideAmounts = Boolean(row(ledger.settings.dailyV6).hideIcsAmounts);
              if (activeDraft.action === "calendarSync") {
                const offsets = Array.isArray(integrationsCfg.calendarReminderOffsets)
                  ? (integrationsCfg.calendarReminderOffsets as unknown[]).map(Number)
                  : undefined;
                const res = await syncLedgerToGoogleCalendar(ledger, asOf, {hideAmounts, reminderOffsetsDays: offsets}, signal);
                setNotice(`Synced ${res.created} new and ${res.updated} existing event(s) to Finance Atlas Calendar (${res.email || "Google"}).`);
              } else if (activeDraft.action === "tasksSync") {
                const res = await syncFollowupsToGoogleTasks(ledger, asOf, {hideAmounts}, signal);
                setNotice(`Synced ${res.created} new and ${res.updated} updated task(s) to Google Tasks (${res.email || "Google"}).`);
              } else if (activeDraft.action === "sheetsExport") {
                const res = await exportLedgerToGoogleSheet(ledger, month, asOf, signal);
                window.open(res.spreadsheetUrl, "_blank", "noopener,noreferrer");
                setNotice(`Exported Google Sheet (${res.email || "Google"}): ${res.spreadsheetUrl}`);
              } else if (activeDraft.action === "docsExport") {
                const res = await exportReportToGoogleDoc(ledger, month, asOf, signal);
                window.open(res.documentUrl, "_blank", "noopener,noreferrer");
                setNotice(`Exported Google Doc (${res.email || "Google"}): ${res.documentUrl}`);
              } else if (activeDraft.action === "driveBackup") {
                const location: DriveBackupLocation = integrationsCfg.driveLocation === "folder" ? "folder" : "appdata";
                const res = await uploadDriveBackup("Atlas-ledger-" + asOf + ".atlasenc", serializeEnvelope(session.envelope), {location}, signal);
                setNotice(`Uploaded encrypted backup ${res.name} to Google Drive (${res.location === "folder" ? "Finance Atlas Backups" : "appDataFolder"}).`);
              } else {
                const res = await syncGmailAutopilot({
                  ledger, asOf, ...deviceProps, save: (cmd) => save(cmd, false, false), force: true, signal
                });
                setNotice(res
                  ? `Gmail sync (${res.email || "Gmail"}): ${res.autoPosted} auto-posted, ${res.queuedClarify} needing clarification, ${res.flaggedIrrelevant} flagged irrelevant.`
                  : "Gmail sync is disabled in Data & settings -> Integrations.");
              }
              return true;
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not complete Google Workspace action.");
              return false;
            }
          }}>
          <p>{activeDraft.summary}</p>
          <p className="editor-note">Your Google OAuth token stays inside this browser session and executes only when you click &ldquo;{actionLabels[activeDraft.action]}&rdquo;.</p>
          {!workspaceReady && <p className="error">
            {!googleWorkspaceAvailable()
              ? "Google Workspace is unavailable in this local/demo build."
              : "Workspace assistant actions are turned off in Data & settings -> Integrations."}
          </p>}
        </Editor>;
      })()}
      {!privacy && accountOpen && <Editor title="Add an account" close={() => {setAccountOpen(false);setError("");}} busy={busy}
        className="atlas-quick-dialog" initialFocus='[name="name"]'>
        <AccountForm {...featureProps} close={() => {setAccountOpen(false);setError("");}} />
      </Editor>}
      {commandOpen && <CommandMenu ledger={ledger} privacy={privacy} query={view === "Transactions" ? search : ""} close={() => setCommandOpen(false)}
        navigate={view => {setSearch("");navigate(view);}} search={query => {navigate("Transactions");setSearch(query);}}
        add={quickEntry} brief={openBrief} asOf={asOf}
        onDraft={draft => {setError("");setNotice("");setAssistantDraft({draft, generation: renderGeneration});}}
        onOpenQuickAdd={() => setQuickAddOpen(true)} />}
      {!privacy && quickAddOpen && <QuickAddDrawer {...featureProps} close={() => setQuickAddOpen(false)}
        onReviewDraft={draft => {setError("");setNotice("");setAssistantDraft({draft, generation: renderGeneration});}} />}
      {!privacy && changesOpen && <RecentChangesDrawer ledger={ledger} close={() => setChangesOpen(false)} />}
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

