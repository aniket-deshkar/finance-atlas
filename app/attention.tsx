"use client";
import {useEffect, useEffectEvent, useMemo, useRef, useState} from "react";
import {useReducedMotion} from "motion/react";
import {SlidingTabs, StatusBadge} from "./components-21st";
import {createPortal} from "react-dom";
import {addReminder, analysisContext, attentionItems, completeReminder, reviewProposals, updateReview, type AgentResult} from "../lib/attention";
import {checkedJson, cloudConfigured, cloudConnected, cloudFetch, connectCloud, disconnectCloud, getCloudUser, json, watchCloudConnection, type CloudIdentity} from "../lib/cloud";
import {fetchSnapshot, publishSnapshot, readHead, type CloudHead} from "../lib/cloud-sync";
import {base64, download} from "../lib/files";
import {dayShift, money, row, rows} from "../lib/ledger";
import type {View} from "../lib/navigation";
import {exportDeviceRecords, preference, saveSnapshot, serializeEnvelope, type Envelope} from "../lib/vault";
import {dateText, Editor, value, type FeatureProps} from "./feature-ui";
import {Icon} from "./icons";

type Props = FeatureProps & {
  visible: boolean; open: boolean; onOpen: () => void; onClose: () => void; privacy: boolean; envelope: Envelope; vaultKey: CryptoKey; cloudMount: HTMLElement | null; navigate: (view: View, target?: string) => void;
  restore: (remote: Envelope, localRevision: string, passphrase: string, signal: AbortSignal) => Promise<void>;
  reissue: (localRevision: string) => Promise<Envelope>;
};
type Conflict = {head: CloudHead; localRevision: string};
const syncPref = "cloud-sync-base:" + process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT + ":" + process.env.NEXT_PUBLIC_ATLAS_ORIGIN;
const message = (problem: unknown) => problem instanceof Error ? problem.message : typeof problem === "string" ? problem : "The operation could not be completed.";

export function AttentionPanel({ledger, month, asOf, busy, save, error: saveError, visible, open, onOpen, onClose, privacy, envelope, vaultKey, navigate, restore, reissue, cloudMount}: Props) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [connected, setConnected] = useState<boolean | null>(() => cloudConnected() || (cloudConfigured ? null : false)), [cloudUser, setCloudUser] = useState<CloudIdentity | null>(getCloudUser), [working, setWorking] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null), [notice, setNotice] = useState(""), [error, setError] = useState("");
  const [review, setReview] = useState<"settings" | "brief" | null>(null), [approved, setApproved] = useState("");
  const [adding, setAdding] = useState(false), [reminderError, setReminderError] = useState("");
  const [filter, setFilter] = useState<"All" | "Reminders" | "Suggestions">("All");
  const [reports, setReports] = useState<string[]>([]);
  const operation = useRef<AbortController | null>(null);
  const autoAttempted = useRef("");
  const [confirmedRevision, setConfirmedRevision] = useState("");
  const [syncFailure, setSyncFailure] = useState("");
  const attempts = useRef(0);
  const mounted = useRef(true);
  const context = useMemo(() => analysisContext(ledger, month, asOf), [ledger, month, asOf]);
  const items = useMemo(() => attentionItems(ledger, month, asOf, context), [ledger, month, asOf, context]);
  const localRevision = envelope.revision;
  const differentVault = Boolean(conflict && conflict.head.salt !== base64(envelope.salt));
  const approvalKey = localRevision + ":" + month + ":" + asOf;
  const confirmed = approved === approvalKey;

  useEffect(() => {
    mounted.current = true;
    const stopWatch = watchCloudConnection((isConnected, identity) => {
      if (!mounted.current) return;
      if (!isConnected) {
        autoAttempted.current = "";
        setConfirmedRevision("");setSyncFailure("");setConflict(null);
      }
      setConnected(isConnected);
      setCloudUser(identity);
    });
    return () => {mounted.current = false;operation.current?.abort();stopWatch();};
  }, []);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const request = new AbortController();
    operation.current = request;
    setWorking(true);setError("");setNotice("");
    try {await work(AbortSignal.any([request.signal, AbortSignal.timeout(125_000)]));}
    catch (problem) {if (!request.signal.aborted && mounted.current) setError(message(problem));}
    finally {operation.current = null;if (mounted.current) setWorking(false);}
  }

  async function sync(local: Envelope, signal: AbortSignal) {
    try {
      await reconcile(local, signal);
      attempts.current = 0;
      setSyncFailure("");
    } catch (problem) {
      if (!signal.aborted || mounted.current) {
        attempts.current++;
        setSyncFailure(message(problem));
      }
      throw problem;
    }
  }

  async function reconcile(local: Envelope, signal: AbortSignal) {
    let acknowledged = local.revision;
    const head = await readHead(signal);
    const base = await preference<string>(syncPref) || null;
    signal.throwIfAborted();
    if (head?.revision === local.revision) {
      await preference(syncPref, local.revision);
    } else if (head && base === local.revision) {
      const remote = await fetchSnapshot(head, signal);
      await saveSnapshot(local, new Date().toISOString() + " · Before cloud update");
      try {await restore(remote, local.revision, "", signal);}
      catch (problem) {
        if (!signal.aborted) setConflict({head, localRevision: local.revision});
        throw problem;
      }
      await preference(syncPref, head.revision);
      acknowledged = head.revision;
    } else if (head && base !== head.revision) {
      setConflict({head, localRevision: local.revision});
      return;
    } else {
      if (!head && base) throw Error("The cloud workspace is missing. Your local vault remains available.");
      if (!await publishSnapshot(local, head?.revision ?? null, signal)) {
        const newer = await readHead(signal);
        if (!newer) throw Error("Cloud sync changed. Try again.");
        setConflict({head: newer, localRevision: local.revision});
        return;
      }
      await preference(syncPref, local.revision);
    }
    setConflict(null);
    setConfirmedRevision(acknowledged);
  }

  const autoSync = useEffectEvent(() => {
    if (busy || working || conflict) return;
    autoAttempted.current = envelope.revision;
    void run(signal => sync(envelope, signal));
  });
  useEffect(() => {
    if (!connected || busy || working || conflict) return;
    const retry = autoAttempted.current === localRevision;
    if (retry && (!syncFailure || attempts.current > 4)) return;
    const timeout = setTimeout(() => autoSync(), retry ? 2500 * 2 ** attempts.current : 650);
    return () => clearTimeout(timeout);
  }, [localRevision, connected, busy, working, conflict, syncFailure]);

  const refreshOnFocus = useEffectEvent(() => {
    if (!connected || busy || working || conflict || operation.current) return;
    void run(signal => sync(envelope, signal));
  });
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") refreshOnFocus(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {window.removeEventListener("online", refresh);window.removeEventListener("focus", refresh);document.removeEventListener("visibilitychange", refresh);};
  }, []);

  async function resolveConflict(passphrase: string, useRemote: boolean, signal: AbortSignal) {
    if (!conflict || conflict.localRevision !== envelope.revision) {
      await sync(envelope, signal);
      throw Error("Review the refreshed conflict before choosing a version.");
    }
    const latest = await readHead(signal);
    if (!latest || latest.revision !== conflict.head.revision) {
      await sync(envelope, signal);
      throw Error("The cloud revision changed. Review the current copies.");
    }
    const remote = await fetchSnapshot(latest, signal);
    const now = new Date().toISOString();
    await saveSnapshot(envelope, now + " · Local conflict copy");
    await saveSnapshot(remote, now + " · Cloud conflict copy");
    signal.throwIfAborted();
    if (useRemote) {
      await restore(remote, localRevision, passphrase, signal);
      await preference(syncPref, remote.revision);
    } else {
      const updated = await reissue(localRevision);
      if (!await publishSnapshot(updated, remote.revision, signal)) {
        const head = await readHead(signal);
        if (head) setConflict({head, localRevision: updated.revision});
        throw Error("The cloud changed again. Both copies remain recoverable.");
      }
      await preference(syncPref, updated.revision);
    }
    setConflict(null);setSyncFailure("");autoAttempted.current = "";setNotice("Vault version selected. Earlier copies are in recovery history.");
  }

  async function analyze(signal: AbortSignal) {
    if (privacy || !confirmed) return;
    const {results} = await checkedJson<{results: AgentResult[]}>(await cloudFetch("/v1/ai/analyze", json(context.summary, signal)));
    const next = reviewProposals(results, context);
    signal.throwIfAborted();
    if (!await save(candidate => {
      if (candidate.revision !== ledger.revision) throw Error("The ledger changed during analysis. Review the new figures before trying again.");
      const old = rows(candidate.settings.attentionSuggestions).filter(item => !next.some(suggestion => suggestion.id === item.id));
      const examined = new Set([...context.evidence.values()].map(item => item.id));
      return {...candidate, settings: {...candidate.settings, attentionSuggestions: [...old.map(item => examined.has(String(item.id)) ? {...item, stale: true} : item), ...next].slice(-100)}};
    })) throw Error("The review items could not be saved.");
    setReports(results.map(result => (result.specialist === "spending" ? "Spending Analyst" : "Obligations Analyst") + " · " + result.status.replaceAll("_", " ")));
    setReview(null);setApproved("");
    setNotice(next.length ? "Review suggestions saved." : "No suggestions from the available evidence.");
  }

  function closeBrief() {
    setAdding(false);setReminderError("");setFilter("All");
    if (review === "brief") {setReview(null);setApproved("");}
    onClose();
  }

  const approval = !privacy && <div className="atlas-analysis-review">
    <h3>Approve the figures sent to Gemini</h3>
    <p>Reporting period {context.summary.start} through {context.summary.end}. Data as of {asOf}.</p>
    <ul>{context.summary.spending.map(item => <li key={item.id}>{item.id} · Actual {money(item.actual)} · Budget {money(item.budget)}</li>)}
      {context.summary.obligations.map(item => <li key={item.id}>{item.id} · {item.kind} · {item.status} · {item.dueDate} · {money(item.amount)}</li>)}</ul>
    <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setApproved(event.target.checked ? approvalKey : "")} />Send these figures for this analysis</label>
    <button type="button" className="primary" disabled={!confirmed || working || busy} onClick={() => {setApproved("");void run(analyze);}}>Run both specialists</button>
  </div>;

  const isReminder = (item: typeof items[number]) => item.source === "reminder" || item.source === "personal" || Boolean(item.dueDate);
  const shown = filter === "All" ? items : items.filter(item => isReminder(item) === (filter === "Reminders"));
  const renderItems = (entries: typeof items, expanded: boolean) => entries.length
    ? <ul className="attention-items">{entries.map(item => <li key={item.id} className="atlas-brief-item">
      <span className="atlas-stat-icon" data-tone={isReminder(item) ? "sky" : "violet"}><Icon name={isReminder(item) ? "bell" : "sparkle"} /></span>
      <div><small>{item.source === "personal" ? "Personal reminder" : item.source === "specialist" ? "Specialist suggestion" : isReminder(item) ? "Reminder" : "Ledger check"}
        {item.stale && " · Updated figures"}</small>
      <strong>{item.title}</strong>
      <p>{item.source === "personal" ? (item.dueDate! <= asOf ? "Due · " : "Scheduled · ") + dateText(item.dueDate!) : item.detail}</p>
      {expanded && <div className="atlas-brief-item-actions">
        {item.source === "personal" ? <button type="button" disabled={busy} onClick={() => void save(s => completeReminder(s, item.id))}><Icon name="check" /><span>Mark complete</span></button> :
          <><button type="button" onClick={() => {closeBrief();navigate(item.view, item.target);}}><span>Review</span><Icon name="right" /></button>
          <button type="button" disabled={busy} onClick={() => void save(s => updateReview(s, item, "dismissed"))}><Icon name="close" /><span>Dismiss</span></button></>}
        {item.source !== "personal" || item.dueDate! <= asOf ? <button type="button" disabled={busy}
          onClick={() => void save(s => updateReview(s, item, "snoozed", dayShift(asOf, 1)))}><Icon name="clock" /><span>Snooze until tomorrow</span></button> : null}
      </div>}</div>
    </li>)}</ul>
    : <p className="atlas-brief-empty">{filter === "All" ? "You’re all caught up." : "Nothing to review here yet."}</p>;

  const current = connected && confirmedRevision === localRevision && !conflict && !syncFailure;
  return <>{cloudMount && createPortal(<section className="panel stack" aria-label="Cloud connection">
    <div className="panel-head"><div><div className="atlas-cloud-head"><h2>Encrypted ledger sync</h2>
      <StatusBadge tone={conflict || syncFailure ? "warning" : current ? "success" : "neutral"} dot>
        {connected === null ? "Checking" : !connected ? "On this device" : conflict ? "Needs review" : working ? "Checking…" : syncFailure ? "Sync failed" : current ? "Synced" : "Pending"}
      </StatusBadge></div>
      <p className="muted">{connected && cloudUser?.email
        ? <>Connected as <strong>{cloudUser.email}</strong> · Documents and chat stay on this device.</>
        : "Google sync is available to the configured owner. It copies the encrypted ledger across devices."}</p>
    </div>
      <div className="button-row">{cloudConfigured && (connected === null ? <span className="muted" role="status">Checking Google Cloud connection…</span> : connected ? <>
        <button type="button" disabled={working || busy || privacy} onClick={() => {setReview(review === "settings" ? null : "settings");setApproved("");}}><Icon name="shield" /><span>Review data for AI analysis</span></button>
        <button type="button" disabled={working} onClick={() => void run(async () => {await disconnectCloud();setConnected(false);setConflict(null);setReview(null);setApproved("");})}><Icon name="logout" /><span>Disconnect cloud</span></button>
      </> : <button type="button" className="primary" disabled={working || busy} onClick={() => void run(async signal => {
        await connectCloud(signal);signal.throwIfAborted();setConnected(true);setNotice("Connected. Checking your ledger…");
      })}><Icon name="globe" /><span>Connect to Google Cloud</span></button>)}</div>
    </div>
    {!cloudConfigured && <p className="muted">Local checks are available. Cloud sync and AI require a configured Finance Atlas deployment.</p>}
    {connected && syncFailure && !conflict && <button disabled={working || busy} onClick={() => void run(signal => sync(envelope,signal))}>Retry sync</button>}
    {notice && <p role="status">{notice}</p>}{error && <p role="alert" className="error">{error}</p>}
    {conflict && <div className="editor-note">
      <h3>Review different vault versions</h3>
      <p>Choose the version to keep. Finance Atlas saves both encrypted versions to local recovery before changing the active copy.</p>
      {differentVault && <p role="status">The cloud copy belongs to a different vault. Local documents and Assistant history stay with this device's current vault. Download a separate device backup before switching.</p>}
      <div className="button-row">
        <button type="button" disabled={working || busy} onClick={() => download("Finance_Atlas_Local_Conflict.atlasenc", serializeEnvelope(envelope))}>Export local copy</button>
        {differentVault && <button type="button" disabled={working || busy} onClick={() => void run(async signal => {
          const backup = await exportDeviceRecords(envelope.salt, vaultKey);
          signal.throwIfAborted();
          download("Finance_Atlas_Device_Conflict.atlasdevice", backup);
        })}>Export device records</button>}
        <button type="button" disabled={working || busy} onClick={() => void run(async signal => download("Finance_Atlas_Cloud_Conflict.atlasenc", serializeEnvelope(await fetchSnapshot(conflict.head, signal))))}>Export cloud copy</button>
        <button type="button" disabled={working || busy} onClick={() => void run(signal => resolveConflict("", false, signal))}>Keep this device’s version</button>
      </div>
      <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget, data = new FormData(form);
        if (differentVault && !data.has("acknowledgeDeviceRecords")) return;
        const passphrase = String(data.get("cloudPassphrase") ?? "");
        form.reset();void run(signal => resolveConflict(passphrase, true, signal));
      }}>
        <label>Cloud vault passphrase {!differentVault && <span className="muted">(leave blank if it matches this device)</span>}
          <input type="password" name="cloudPassphrase" autoComplete="off" required={differentVault} disabled={working || busy} /></label>
        {differentVault && <label className="checkbox"><input type="checkbox" name="acknowledgeDeviceRecords" required disabled={working || busy} />
          I understand that this switch does not carry over documents or chat history</label>}
        <button type="submit" disabled={working || busy}>Use cloud version</button>
      </form>
    </div>}
    {review === "settings" && approval}
    {reports.length > 0 && <p className="muted">{reports.join(" · ")}</p>}
  </section>, cloudMount)}
  {visible && !privacy && connected && (conflict || syncFailure) && <button type="button" className="atlas-sync-warning" onClick={() => navigate("Data & settings","security")}>{conflict ? "Review sync conflict" : "Ledger sync failed · Review"}</button>}
  {visible && <section className="atlas-brief" aria-label="Needs your attention">
    <header><span className="atlas-brief-mark"><Icon name="sparkle" /></span><div><h2>Atlas Brief</h2><p>{privacy ? "Private" : items.length ? items.length + " to review" : "Nothing to review"}</p></div>
      {!privacy && <button type="button" className="icon-button" aria-label="Open Atlas Brief" onClick={onOpen}><Icon name="expand" /></button>}</header>
    {privacy ? <p className="atlas-brief-empty">Brief hidden while amounts are private.</p> : <>
      {renderItems(items.slice(0, 3), false)}
      <footer><button type="button" onClick={onOpen}>Open brief <Icon name="right" /></button>
        <button type="button" onClick={() => {setAdding(true);onOpen();}} aria-label="Add a reminder"><Icon name="plus" /> Reminder</button></footer>
    </>}
  </section>}
  {open && !privacy && createPortal(<Editor title="Atlas Brief" close={closeBrief} busy={busy} className="atlas-brief-editor">
    <div className="atlas-brief-dialog">
      <div className="atlas-brief-tools">
        <SlidingTabs
          variant="neutral"
          label="Filter brief"
          value={filter}
          reduced={reduced}
          onChange={setFilter}
          items={[{id: "All", label: "All", icon: "layers"}, {id: "Reminders", label: "Reminders", icon: "bell"}, {id: "Suggestions", label: "Suggestions", icon: "sparkle"}]}
        />
        <button type="button" onClick={() => setAdding(!adding)}><Icon name="plus" /> Reminder</button>
      </div>
      {adding && <form className="atlas-reminder-form" onSubmit={async event => {
        event.preventDefault();setReminderError("");
        const data = new FormData(event.currentTarget);
        try {
          if (await save(s => addReminder(s, value(data, "reminderTitle"), value(data, "reminderDate"), asOf))) {
            setAdding(false);setFilter("Reminders");
          }
        } catch (problem) {setReminderError(message(problem));}
      }}>
        <label>Remind me to<input name="reminderTitle" placeholder="Review rent renewal" maxLength={120} required /></label>
        <label>On<input name="reminderDate" type="date" min={asOf} defaultValue={asOf} required /></label>
        <button type="submit" className="primary" disabled={busy}>Save reminder</button>
      </form>}
      {(reminderError || saveError) && <p className="error" role="alert">{reminderError || saveError}</p>}
      {renderItems(shown, true)}
      {cloudConfigured && <div className="atlas-brief-specialists">
        <div><strong>Spending & obligations specialists</strong><p>Review budget figures and upcoming payments with Gemini.</p></div>
        <button type="button" disabled={working || busy} onClick={() => {
          if (connected) {setReview(review === "brief" ? null : "brief");setApproved("");}
          else {closeBrief();navigate("Data & settings", "AI & providers");}
        }}>{connected ? "Review figures" : "Connect specialists"}</button>
      </div>}
      {review === "brief" && approval}
      {working && <p role="status">Working with Finance Atlas Cloud…</p>}
      {notice && <p role="status">{notice}</p>}
      {reports.length > 0 && <p className="muted">{reports.join(" · ")}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </div>
  </Editor>, document.body)}</>;
}
