"use client";

import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { SlidingTabs, StatusBadge } from "./components-21st";
import { accountName, Panel, type FeatureProps } from "./feature-ui";
import {
  gmailAutoLog, gmailReviewQueue, resolveGmailQueueItem, runGmailAutopilotOnLedger,
  type GmailQueueItem
} from "../lib/gmail-autopilot";
import {vehicleExpenseClassifications, workspaceRows} from "../lib/assets";
import { processSingleGmailAttachment, syncGmailAutopilot } from "../lib/gmail-sync-runner";
import { googleWorkspaceAvailable } from "../lib/google-workspace";
import { kinds, minor, money, row, type EntryKind, type PlaceLocation } from "../lib/ledger";
import { PlaceLookupControl } from "./spend-map";
import { Icon } from "./icons";

export function GmailAutopilotPanel(props: FeatureProps & {scope: string; vaultKey: CryptoKey}) {
  const {ledger, asOf, save, busy, scope, vaultKey} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [tab, setTab] = useState<"clarify" | "flagged" | "posted">("clarify");
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const queue = gmailReviewQueue(ledger);
  const clarifyItems = queue.filter(item => item.status === "clarify");
  const flaggedItems = queue.filter(item => item.status === "flagged");
  const postedLog = gmailAutoLog(ledger);
  const autoPostEnabled = row(ledger.settings.integrations).autoPostGmail !== false;

  const runNow = async () => {
    setSyncing(true);setNotice("");setError("");
    try {
      const res = await syncGmailAutopilot({
        ledger, asOf, scope, vaultKey, save, force: true, signal: AbortSignal.timeout(60_000),
      });
      if (!res) {
        setNotice("Gmail sync is turned off in Data & settings -> Integrations.");
      } else {
        setNotice(`Gmail sync (${res.email || "Gmail"}): ${res.autoPosted} auto-posted, ${res.queuedClarify} need clarification, ${res.flaggedIrrelevant} flagged irrelevant.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sync Gmail alerts and statements.");
    } finally {setSyncing(false);}
  };

  return <Panel
    title="Gmail auto-entry & clarification queue"
    subtitle={`Auto-entry is ${autoPostEnabled ? "enabled" : "paused"} · records Transaction IDs & flags irrelevant notices automatically`}
    action={<div className="button-row">
      {clarifyItems.length > 0 && <StatusBadge dot tone="warning">{clarifyItems.length} to clarify</StatusBadge>}
      {googleWorkspaceAvailable() && <button type="button" className="primary" disabled={busy || syncing} onClick={() => void runNow()}>
        <Icon name="mail" /><span>{syncing ? "Syncing Gmail…" : "Sync Gmail now"}</span>
      </button>}
    </div>}
  >
    <div className="atlas-explore-toolbar">
      <SlidingTabs
        variant="capsule"
        label="Gmail queue views"
        value={tab}
        reduced={reduced}
        onChange={setTab}
        items={[
          {id: "clarify", label: `Clarifications (${clarifyItems.length})`, icon: "bell"},
          {id: "flagged", label: `Flagged / irrelevant (${flaggedItems.length})`, icon: "shield"},
          {id: "posted", label: `Auto-posted (${postedLog.length})`, icon: "check"},
        ]}
      />
    </div>
    {notice && <p role="status" className="notice">{notice}</p>}
    {error && <p role="alert" className="error">{error}</p>}

    {tab === "clarify" && (clarifyItems.length === 0
      ? <p className="muted">No Gmail transactions or statements waiting for clarification.</p>
      : <div className="stack">
          {clarifyItems.map(item => item.sourceKind === "locked-pdf"
            ? <LockedPdfQueueCard key={item.id} item={item} {...props} busy={busy || syncing} onStatus={(m, e) => {setNotice(m);setError(e);}} />
            : <ClarifyTransactionCard key={item.id} item={item} {...props} busy={busy || syncing} onStatus={(m, e) => {setNotice(m);setError(e);}} />
          )}
        </div>)}

    {tab === "flagged" && (flaggedItems.length === 0
      ? <p className="muted">No irrelevant or duplicate items flagged.</p>
      : <div className="stack">
          <div className="button-row">
            <button type="button" disabled={busy || syncing} onClick={() => void save(s => ({
              ...s, settings: {...s.settings, gmailReviewQueue: gmailReviewQueue(s).filter(q => q.status !== "flagged")}
            }))}><Icon name="trash" /><span>Clear all flagged</span></button>
          </div>
          {flaggedItems.map(item => <div key={item.id} className="statement-review">
            <div className="button-row">
              <strong>{item.note || item.subject}</strong>
              <StatusBadge tone="neutral">{item.reason}</StatusBadge>
            </div>
            {item.snippet && <p className="muted">{item.snippet}</p>}
            {item.transactionRef && <small className="muted">Transaction ID / Ref: {item.transactionRef}</small>}
            <div className="button-row">
              <button type="button" disabled={busy || syncing} onClick={() => {
                void save(s => resolveGmailQueueItem({ledger: s, itemId: item.id, action: "promote", asOf}));
                setTab("clarify");
              }}>Move to clarifications</button>
              <button type="button" disabled={busy || syncing} onClick={() => void save(s => resolveGmailQueueItem({ledger: s, itemId: item.id, action: "dismiss", asOf}))}>Dismiss</button>
            </div>
          </div>)}
        </div>)}

    {tab === "posted" && (postedLog.length === 0
      ? <p className="muted">Transactions recorded automatically from Gmail alerts &amp; statements appear here.</p>
      : <div className="atlas-security-list">
          {postedLog.map(entry => <div key={entry.id} className="atlas-security-subitem">
            <span>
              <strong>{entry.note}</strong> · {money(minor(entry.amount))} · {entry.category || "Transfer"} · {accountName(ledger, entry.accountId)} · {entry.date}
              {entry.transactionRef ? ` · Ref ${entry.transactionRef}` : ""}
            </span>
            <StatusBadge tone="success">{entry.sourceKind === "statement-row" ? "Statement auto" : "Gmail auto"}</StatusBadge>
          </div>)}
        </div>)}
  </Panel>;
}

function LockedPdfQueueCard({item, ledger, asOf, save, busy, scope, vaultKey, onStatus}: FeatureProps & {
  item: GmailQueueItem;
  scope: string;
  vaultKey: CryptoKey;
  onStatus: (notice: string, error: string) => void;
}) {
  const needsPassword = item.missingFields.includes("password");
  const [password, setPassword] = useState("");
  const [savePassword, setSavePassword] = useState(true);
  const [accountId, setAccountId] = useState(item.accountId);
  const [working, setWorking] = useState(false);

  return <form className="statement-review stack" onSubmit={async event => {
    event.preventDefault();
    if (!item.attachmentMeta) return;
    setWorking(true);onStatus("", "");
    try {
      const processed = await processSingleGmailAttachment({
        meta: item.attachmentMeta,
        ledger,
        asOf,
        scope,
        vaultKey,
        manualPassword: needsPassword ? password : "",
        savePassword: needsPassword && savePassword,
        accountIdOverride: accountId || undefined,
        signal: AbortSignal.timeout(45_000),
      });
      if (processed.input.locked) {
        onStatus("", "Incorrect PDF password. Please check and try again.");
        setWorking(false);
        return;
      }
      const outcome = await runGmailAutopilotOnLedger({
        ledger: {
          ...processed.ledger,
          settings: {
            ...processed.ledger.settings,
            gmailReviewQueue: gmailReviewQueue(processed.ledger).filter(q => q.id !== item.id),
          },
        },
        asOf,
        messages: [],
        statements: [processed.input],
        autoPost: row(processed.ledger.settings.integrations).autoPostGmail !== false,
      });
      await save(() => outcome.ledger);
      onStatus(`Unlocked ${item.attachmentMeta.filename}: ${outcome.autoPosted} auto-posted, ${outcome.queuedClarify} queued for clarification.`, "");
    } catch (err) {
      onStatus("", err instanceof Error ? err.message : "Could not unlock and import statement.");
    } finally {setWorking(false);}
  }}>
    <div>
      <strong>{item.attachmentMeta?.filename || item.note}</strong>
      <p className="muted">{item.reason}</p>
    </div>
    <div className="filter-row">
      {needsPassword && <label>PDF password<input type="password" required value={password} disabled={busy || working} onChange={e => setPassword(e.target.value)} autoComplete="off" /></label>}
      <label>Account<select value={accountId} required={!needsPassword} disabled={busy || working} onChange={e => setAccountId(e.target.value)}>
        <option value="">Detect automatically / Choose account</option>
        {ledger.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
    </div>
    {needsPassword && <label className="checkbox"><input type="checkbox" checked={savePassword} disabled={busy || working} onChange={e => setSavePassword(e.target.checked)} />Save PDF password in encrypted vault for hands-free unlock next time</label>}
    <div className="button-row">
      <button type="submit" className="primary" disabled={busy || working}>{working ? "Unlocking…" : "Unlock & process statement"}</button>
      <button type="button" disabled={busy || working} onClick={() => void save(s => resolveGmailQueueItem({ledger: s, itemId: item.id, action: "dismiss", asOf}))}>Dismiss</button>
    </div>
  </form>;
}

function ClarifyTransactionCard({item, ledger, asOf, save, busy, onStatus}: FeatureProps & {
  item: GmailQueueItem;
  onStatus: (notice: string, error: string) => void;
}) {
  const [type, setType] = useState<EntryKind | "">(item.type);
  const [accountId, setAccountId] = useState(item.accountId);
  const [toId, setToId] = useState(item.toId || "");
  const [category, setCategory] = useState(item.category);
  const [date, setDate] = useState(item.date || asOf);
  const [amountVal, setAmountVal] = useState(item.amount > 0 ? String(item.amount) : "");
  const [note, setNote] = useState(item.note);
  const [transactionRef, setTransactionRef] = useState(item.transactionRef);
  const [location, setLocation] = useState<PlaceLocation | null>(null);
  const [vehicleId, setVehicleId] = useState(item.vehicleId || "");
  const [vehicleClassification, setVehicleClassification] = useState(item.vehicleClassification || "Fuel or charging");
  const [rememberRule, setRememberRule] = useState(true);

  const vehicles = workspaceRows(ledger, "vehicles");
  const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
  const needsDest = type === "transfer" || type === "cardPayment";

  return <form className="statement-review stack" onSubmit={async event => {
    event.preventDefault();onStatus("", "");
    try {
      const parsedAmt = Number(amountVal);
      if (!(parsedAmt > 0) || !type || !accountId) {
        onStatus("", "Select transaction type, account, and positive amount.");
        return;
      }
      const ok = await save(s => resolveGmailQueueItem({
        ledger: s,
        itemId: item.id,
        action: "approve",
        asOf,
        input: {
          type,
          amount: parsedAmt,
          date,
          accountId,
          toId: needsDest ? toId : "",
          category: needsDest ? "" : category,
          note,
          transactionRef,
          paymentMode: item.paymentMode,
          ...(location ? {location} : {}),
          vehicleId: !needsDest ? vehicleId : "",
          vehicleClassification: !needsDest && vehicleId ? vehicleClassification : "",
          rememberRule,
        },
      }));
      if (ok) onStatus(`Recorded "${note || kinds[type]}"${transactionRef ? ` (Ref ${transactionRef})` : ""}.`, "");
    } catch (err) {
      onStatus("", err instanceof Error ? err.message : "Could not record transaction.");
    }
  }}>
    <div className="button-row">
      <strong>{item.subject}</strong>
      <StatusBadge tone="warning">{item.reason}</StatusBadge>
    </div>
    {item.snippet && <p className="muted">{item.snippet}</p>}
    <div className="filter-row">
      <label>Type<select required value={type} disabled={busy} onChange={e => {
        const nextType = e.target.value as EntryKind | "";
        setType(nextType);
        setCategory("");
      }}>
        <option value="">Choose type</option>
        {(Object.keys(kinds) as EntryKind[]).map(k => <option key={k} value={k}>{kinds[k]}</option>)}
      </select></label>
      <label>Amount ₹<input required inputMode="decimal" value={amountVal} disabled={busy} onChange={e => setAmountVal(e.target.value)} /></label>
      <label>Date<input type="date" required max={asOf} value={date} disabled={busy} onChange={e => setDate(e.target.value)} /></label>
      <label>{needsDest ? "From account" : "Account"}<select required value={accountId} disabled={busy} onChange={e => setAccountId(e.target.value)}>
        <option value="">Choose account</option>
        {ledger.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      {needsDest ? <label>To account<select required value={toId} disabled={busy} onChange={e => setToId(e.target.value)}>
        <option value="">Choose destination</option>
        {ledger.accounts.filter(a => a.id !== accountId && (type !== "cardPayment" || a.type === "credit")).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label> : <label>Category<select required={Boolean(type)} value={category} disabled={busy} onChange={e => setCategory(e.target.value)}>
        <option value="">Choose category</option>
        {categories.map(c => <option key={c} value={c}>{c}</option>)}
      </select></label>}
      <label>Description / merchant<input maxLength={1200} value={note} disabled={busy} onChange={e => setNote(e.target.value)} /></label>
      <label>Transaction ID / Ref<input maxLength={80} value={transactionRef} disabled={busy} onChange={e => setTransactionRef(e.target.value)} placeholder="UPI Ref / UTR" /></label>
      {!needsDest && vehicles.length > 0 && <>
        <label>Link to vehicle (optional)<select value={vehicleId} disabled={busy} onChange={e => setVehicleId(e.target.value)}>
          <option value="">None</option>
          {vehicles.map(v => <option key={String(v.id)} value={String(v.id)}>{String(v.name)}</option>)}
        </select></label>
        {vehicleId && <label>Vehicle cost type<select value={vehicleClassification} disabled={busy} onChange={e => setVehicleClassification(e.target.value)}>
          {vehicleExpenseClassifications.map(c => <option key={c} value={c}>{c}</option>)}
        </select></label>}
      </>}
    </div>
    {!needsDest && <PlaceLookupControl
      ledger={ledger}
      query={note}
      allowedCategories={categories}
      selected={location}
      disabled={busy}
      onSelect={s => {
        setLocation({placeId: s.placeId, label: s.label, ...(s.address ? {address: s.address} : {}), ...(s.city ? {city: s.city} : {}), ...(s.lat !== undefined ? {lat: s.lat} : {}), ...(s.lng !== undefined ? {lng: s.lng} : {}), ...(s.placeType ? {placeType: s.placeType} : {})});
        setNote(s.label);
        if (s.categorySuggestion) setCategory(s.categorySuggestion);
      }}
      onClear={() => setLocation(null)}
    />}
    {!needsDest && <label className="checkbox"><input type="checkbox" checked={rememberRule} disabled={busy} onChange={e => setRememberRule(e.target.checked)} />Remember merchant &rarr; category rule for future auto-entry</label>}
    <div className="button-row">
      <button type="submit" className="primary" disabled={busy}><Icon name="check" /><span>Approve &amp; record</span></button>
      <button type="button" disabled={busy} onClick={() => void save(s => resolveGmailQueueItem({ledger: s, itemId: item.id, action: "dismiss", asOf}))}>Ignore / irrelevant</button>
    </div>
  </form>;
}
