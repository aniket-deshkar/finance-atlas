"use client";
import {useEffect, useMemo, useState} from "react";
import {AnimatePresence, motion, useReducedMotion} from "motion/react";
import {SlidingTabs, StatusBadge} from "./components-21st";
import {createPortal} from "react-dom";
import {addReminder, analysisContext, attentionItems, completeReminder, reviewProposals, updateReview, type AgentResult} from "../lib/attention";
import {netPosition, paymentCoverage, upsertService} from "../lib/finance";
import {expiryRadar, ledgerDoctorReport, recurringCandidates, subscriptionInsights} from "../lib/intelligence";
import {checkedJson, cloudConfigured, cloudFetch, json} from "../lib/cloud";
import {fetchSnapshot} from "../lib/cloud-sync";
import {useLedgerSync, message, type SyncOptions} from "./use-ledger-sync";
import {base64, download} from "../lib/files";
import {dayShift, money, row, rows} from "../lib/ledger";
import type {View} from "../lib/navigation";
import {exportDeviceRecords, serializeEnvelope} from "../lib/vault";
import {dateText, DateField, Editor, value, type FeatureProps} from "./feature-ui";
import {AtlasEditionsLogo, EditionsOrbCanvas} from "./editions-scene";
import {GoogleMark, Icon} from "./icons";

type Props = FeatureProps & SyncOptions & {
  briefMount: HTMLElement | null; open: boolean; onOpen: () => void; onClose: () => void; privacy: boolean; vaultKey: CryptoKey; cloudMount: HTMLElement | null; navigate: (view: View, target?: string) => void;
};

export function AttentionPanel({ledger, month, asOf, busy, save, error: saveError, briefMount, open, onOpen, onClose, privacy, envelope, vaultKey, navigate, restore, reissue, cloudMount}: Props) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const {connected, cloudUser, working, conflict, notice, error, syncFailure, status, run, setNotice,
    connect, disconnect, resolveConflict, retry} = useLedgerSync({envelope, busy, restore, reissue});
  const [review, setReview] = useState<"settings" | "brief" | null>(null), [approved, setApproved] = useState("");
  const [adding, setAdding] = useState(false), [reminderError, setReminderError] = useState("");
  const [filter, setFilter] = useState<"All" | "Reminders" | "Suggestions" | "Inbox">("All");
  const [reports, setReports] = useState<string[]>([]);
  useEffect(() => {
    if (!connected) {
      setReview(null);
      setApproved("");
    }
  }, [connected]);
  const showBrief = Boolean(briefMount || open || review);
  const context = useMemo(() => showBrief ? analysisContext(ledger, month, asOf) : null, [ledger, month, asOf, showBrief]);
  const items = useMemo(() => context ? attentionItems(ledger, month, asOf, context) : [], [ledger, month, asOf, context, showBrief]);
  const unifiedFeed = useMemo(() => {
    if (!showBrief || privacy) return {recurring: [], priceRises: [], expiring: [], doctor: []};
    return {
      recurring: recurringCandidates(ledger, asOf),
      priceRises: subscriptionInsights(ledger, asOf).filter(s => s.priceDelta > 0 || s.mandateStatus === "expired" || s.mandateStatus === "mismatch"),
      expiring: expiryRadar(ledger, asOf, 60),
      doctor: ledgerDoctorReport(ledger, asOf)
    };
  }, [ledger, asOf, showBrief, privacy]);
  const inboxTotal = items.length + unifiedFeed.recurring.length + unifiedFeed.priceRises.length + unifiedFeed.expiring.length + unifiedFeed.doctor.length;
  const localRevision = envelope.revision;
  const differentVault = Boolean(conflict && conflict.head.salt !== base64(envelope.salt));
  const approvalKey = localRevision + ":" + month + ":" + asOf;
  const confirmed = approved === approvalKey;

  async function analyze(signal: AbortSignal) {
    if (privacy || !confirmed || !context) return;
    const {results} = await checkedJson<{results: AgentResult[]}>(await cloudFetch("/v1/ai/analyze", json({...context.summary, runId: crypto.randomUUID()}, signal)));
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

  const approval = context && !privacy && <div className="atlas-analysis-review">
    <h3>Approve the figures sent to Gemini</h3>
    <p>Reporting period {context.summary.start} through {context.summary.end}. Data as of {asOf}.</p>
    <ul>{context.summary.spending.map(item => <li key={item.id}>{item.id} · Actual {money(item.actual)} · Budget {money(item.budget)}</li>)}
      {context.summary.obligations.map(item => <li key={item.id}>{item.id} · {item.kind} · {item.status} · {item.dueDate} · {money(item.amount)}</li>)}</ul>
    <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setApproved(event.target.checked ? approvalKey : "")} />Send these figures for this analysis</label>
    <button type="button" className="primary" disabled={!confirmed || working || busy} onClick={() => {setApproved("");void run(analyze);}}>Run both specialists</button>
  </div>;

  const isReminder = (item: typeof items[number]) => item.source === "reminder" || item.source === "personal" || Boolean(item.dueDate);
  const shown = filter === "All" ? items : filter === "Inbox" ? [] : items.filter(item => isReminder(item) === (filter === "Reminders"));
  const briefCoverage = useMemo(() => {
    if (!showBrief || privacy) return null;
    const pos = netPosition(ledger, asOf);
    return paymentCoverage(ledger, asOf, pos.cash);
  }, [ledger, asOf, showBrief, privacy]);
  const renderItems = (entries: typeof items, expanded: boolean) => entries.length
    ? <ul className="attention-items"><AnimatePresence initial={false}>{entries.map((item, idx) => {
      const reminder = isReminder(item);
      const urgent = Boolean(item.dueDate && item.dueDate <= asOf);
      return <motion.li key={item.id} className="atlas-brief-item" data-kind={reminder ? "reminder" : "check"} data-urgent={urgent}
        layout={!reduced}
        initial={reduced ? false : {opacity: 0, y: 6}}
        animate={{opacity: 1, y: 0}}
        exit={reduced ? undefined : {opacity: 0, y: -4}}
        transition={reduced ? {duration: 0} : {duration: 0.2, delay: Math.min(idx * 0.035, 0.14), ease: [0.23, 1, 0.32, 1]}}>
      <span className="atlas-stat-icon" data-tone={reminder ? "sky" : "violet"}><Icon name={reminder ? "bell" : "sparkle"} /></span>
      <div><div className="atlas-brief-item-head"><small>{item.source === "personal" ? "Personal reminder" : item.source === "specialist" ? "Specialist" : reminder ? "Reminder" : "Ledger check"}
        {item.stale && " · Updated"}</small>
        {urgent && <span className="atlas-brief-pill" data-tone="warning">Due now</span>}</div>
      <strong>{item.title}</strong>
      <p>{item.source === "personal" ? (item.dueDate! <= asOf ? "Due · " : "Scheduled · ") + dateText(item.dueDate!) : item.detail}</p>
      <div className="atlas-brief-item-actions">
        {item.source === "personal" ? <button type="button" disabled={busy} onClick={() => void save(s => completeReminder(s, item.id))}><Icon name="check" /><span>{expanded ? "Mark complete" : "Done"}</span></button> :
          <><button type="button" onClick={() => {if (expanded) closeBrief();navigate(item.view, item.target);}}><span>Review</span><Icon name="right" /></button>
          {expanded && <button type="button" disabled={busy} onClick={() => void save(s => updateReview(s, item, "dismissed"))}><Icon name="close" /><span>Dismiss</span></button>}</>}
        {expanded && (item.source !== "personal" || item.dueDate! <= asOf) && <button type="button" disabled={busy}
          onClick={() => void save(s => updateReview(s, item, "snoozed", dayShift(asOf, 1)))}><Icon name="clock" /><span>Snooze until tomorrow</span></button>}
      </div></div>
    </motion.li>;})}</AnimatePresence></ul>
    : <p className="atlas-brief-empty">{filter === "All" ? "You’re all caught up." : "Nothing to review here yet."}</p>;

  const current = status === "Synced";
  return <>
    {cloudConfigured && !privacy && <button type="button" className="atlas-sync-status"
      data-warning={Boolean(conflict || syncFailure)} aria-label={"Ledger sync · " + status}
      onClick={() => {
        navigate("Data & settings", "security");
        requestAnimationFrame(() => document.getElementById("ledger-sync")?.focus());
      }}>
      <Icon name={conflict || syncFailure ? "bell" : "globe"} />
      <span role="status">{status}</span>
    </button>}
    {cloudMount && createPortal(<section className="panel stack" aria-label="Cloud connection">
    <div className="panel-head"><div><div className="atlas-cloud-head"><GoogleMark /><h2>Google account & encrypted sync</h2>
      <StatusBadge tone={conflict || syncFailure ? "warning" : current ? "success" : "neutral"} dot>
        {status}
      </StatusBadge></div>
      <p className="muted">{connected && cloudUser?.email
        ? <>Signed in with Google as <strong>{cloudUser.email}</strong> · Encrypted vault sync & cloud AI are enabled.</>
        : "Sign in with your Google account to sync your encrypted ledger across devices and unlock cloud LLM answers."}</p>
    </div>
      <div className="button-row">{cloudConfigured ? (connected === null ? <span className="muted" role="status">Checking Google sign-in…</span> : connected ? <>
        <button type="button" disabled={working || busy || privacy} onClick={() => {setReview(review === "settings" ? null : "settings");setApproved("");}}><Icon name="shield" /><span>Review data for AI analysis</span></button>
        <button type="button" disabled={working} onClick={disconnect}><Icon name="logout" /><span>Sign out</span></button>
      </> : <button type="button" className="primary atlas-google-signin" disabled={working || busy} onClick={connect}><GoogleMark /><span>Sign in with Google</span></button>)
        : <button type="button" className="atlas-google-signin" disabled><GoogleMark /><span>Sign in with Google (Cloud unconfigured)</span></button>}</div>
    </div>
    {!cloudConfigured && <p className="muted">Local checks are active on this device. Google sign-in, encrypted cloud sync, and Cloud LLM require a Firebase-configured deployment (API key, project ID, and origin).</p>}
    {connected && syncFailure && !conflict && <button disabled={working || busy} onClick={retry}>Retry sync</button>}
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
  {briefMount && createPortal(<section className="atlas-brief atlas-editions-surface" aria-label="Needs your attention">
    <header><span className="atlas-brief-mark atlas-editions-foil"><AtlasEditionsLogo size="sm" /></span><div><h2>Atlas Brief</h2><p>{privacy ? "Private" : inboxTotal ? inboxTotal + " inbox item" + (inboxTotal === 1 ? "" : "s") : "Nothing to review"}</p></div>
      <EditionsOrbCanvas variant="brief" reduced={reduced} className="atlas-brief-orb" />
      {!privacy && <button type="button" className="icon-button" aria-label="Open Atlas Brief" onClick={onOpen}><Icon name="expand" /></button>}</header>
    {privacy ? <p className="atlas-brief-empty">Brief hidden while amounts are private.</p> : <>
      {briefCoverage && (briefCoverage.due > 0 || items.length > 0) && <div className="atlas-brief-summary">
        <span><small>14d dues</small><b>{money(briefCoverage.due)}</b></span>
        <span><small>Coverage</small><b>{briefCoverage.coverage !== null ? `${briefCoverage.coverage}%` : "Clear"}</b></span>
        <span><small>Open items</small><b>{items.length}</b></span>
      </div>}
      {renderItems(items.slice(0, 3), false)}
      <footer><button type="button" onClick={onOpen}>Open brief <Icon name="right" /></button>
        <button type="button" onClick={() => {setAdding(true);onOpen();}} aria-label="Add a reminder"><Icon name="plus" /> Reminder</button></footer>
    </>}
  </section>, briefMount)}
  {open && !privacy && createPortal(<Editor title="Atlas Brief · Unified Inbox" close={closeBrief} busy={busy} className="atlas-brief-editor">
    <div className="atlas-brief-dialog">
      <div className="atlas-editions-banner atlas-editions-brief-banner">
        <div className="atlas-editions-banner-copy">
          <div className="atlas-editions-kicker"><AtlasEditionsLogo size="sm" /><span>Unified Inbox · Live Triage</span></div>
          <strong>{inboxTotal ? `${inboxTotal} active signals across dues, renewals, subscriptions & ledger health` : "All queues clear"}</strong>
        </div>
        <EditionsOrbCanvas variant="brief" reduced={reduced} />
      </div>
      <div className="atlas-brief-tools">
        <SlidingTabs
          variant="neutral"
          label="Filter brief"
          value={filter}
          reduced={reduced}
          onChange={setFilter}
          items={[
            {id: "All", label: "All", icon: "layers", count: items.length},
            {id: "Reminders", label: "Reminders", icon: "bell"},
            {id: "Suggestions", label: "Suggestions", icon: "sparkle"},
            {id: "Inbox", label: "Signals & Health", icon: "shield", count: unifiedFeed.recurring.length + unifiedFeed.priceRises.length + unifiedFeed.expiring.length + unifiedFeed.doctor.length}
          ]}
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
        <DateField name="reminderDate" label="On" initial={asOf} min={asOf} />
        <button type="submit" className="primary" disabled={busy}>Save reminder</button>
      </form>}
      {(reminderError || saveError) && <p className="error" role="alert">{reminderError || saveError}</p>}
      {filter !== "Inbox" && renderItems(shown, true)}
      {(filter === "All" || filter === "Inbox") && (unifiedFeed.recurring.length > 0 || unifiedFeed.priceRises.length > 0 || unifiedFeed.expiring.length > 0 || unifiedFeed.doctor.length > 0) && (
        <div className="atlas-inbox-groups">
          {unifiedFeed.recurring.length > 0 && <div className="atlas-inbox-section">
            <h3>Make these recurring?</h3>
            <ul className="attention-items">{unifiedFeed.recurring.map(cand => <li key={cand.id} className="atlas-brief-item">
              <span className="atlas-stat-icon" data-tone="emerald"><Icon name="refresh" /></span>
              <div>
                <div className="atlas-brief-item-head"><small>Detected monthly pattern · {cand.count} debits</small></div>
                <strong>{cand.merchant} · {money(cand.amount)}</strong>
                <p>Next estimated around {dateText(cand.nextEstimatedDate)}</p>
                <div className="atlas-brief-item-actions">
                  <button type="button" className="primary" disabled={busy} onClick={() => void save(s => upsertService(s, {
                    id: crypto.randomUUID(), name: cand.merchant, kind: "subscription", amount: cand.amount / 100, category: cand.category,
                    accountId: cand.accountId, frequency: "monthly", dueDate: cand.nextEstimatedDate, recurrenceDay: Number(cand.nextEstimatedDate.slice(8)),
                    active: true, autopay: true, remindDays: 3
                  }, false, asOf))}>
                    <Icon name="plus" /><span>Create recurring plan</span>
                  </button>
                </div>
              </div>
            </li>)}</ul>
          </div>}
          {unifiedFeed.priceRises.length > 0 && <div className="atlas-inbox-section">
            <h3>Subscription & mandate alerts</h3>
            <ul className="attention-items">{unifiedFeed.priceRises.map(sub => <li key={sub.id} className="atlas-brief-item">
              <span className="atlas-stat-icon" data-tone="amber"><Icon name="bell" /></span>
              <div>
                <div className="atlas-brief-item-head"><small>{sub.priceDelta > 0 ? "Price rise detected" : "Mandate attention"}</small></div>
                <strong>{sub.name}</strong>
                <p>{sub.priceDelta > 0 ? `${money(sub.previousAmount!)} → ${money(sub.amount)}` : sub.mandateStatus === "expired" ? "UPI AutoPay mandate expired" : "Debit detected without linked bill"}</p>
                <div className="atlas-brief-item-actions"><button type="button" onClick={() => {closeBrief();navigate("Bills & policies");}}><span>Review</span><Icon name="right" /></button></div>
              </div>
            </li>)}</ul>
          </div>}
          {unifiedFeed.expiring.length > 0 && <div className="atlas-inbox-section">
            <h3>Expiring in next 60 days</h3>
            <ul className="attention-items">{unifiedFeed.expiring.map(exp => <li key={exp.id} className="atlas-brief-item">
              <span className="atlas-stat-icon" data-tone="rose"><Icon name="calendar" /></span>
              <div>
                <div className="atlas-brief-item-head"><small>{exp.daysLeft <= 0 ? "Due now" : `In ${exp.daysLeft} days`}</small></div>
                <strong>{exp.title}</strong>
                <p>{dateText(exp.date)}</p>
                <div className="atlas-brief-item-actions"><button type="button" onClick={() => {closeBrief();navigate(exp.view);}}><span>Open</span><Icon name="right" /></button></div>
              </div>
            </li>)}</ul>
          </div>}
          {unifiedFeed.doctor.length > 0 && <div className="atlas-inbox-section">
            <h3>Ledger health check</h3>
            <ul className="attention-items">{unifiedFeed.doctor.slice(0, 6).map(issue => <li key={issue.id} className="atlas-brief-item">
              <span className="atlas-stat-icon" data-tone="violet"><Icon name="shield" /></span>
              <div>
                <div className="atlas-brief-item-head"><small>{issue.severity === "warning" ? "Action needed" : "Advisory"}</small></div>
                <strong>{issue.title}</strong>
                <p>{issue.detail}</p>
                <div className="atlas-brief-item-actions"><button type="button" onClick={() => {closeBrief();navigate(issue.view, issue.target);}}><span>Fix</span><Icon name="right" /></button></div>
              </div>
            </li>)}</ul>
          </div>}
        </div>
      )}
      {cloudConfigured && <div className="atlas-brief-specialists">
        <div><strong>Spending & obligations specialists</strong><p>Review budget figures and upcoming payments with Gemini.</p></div>
        <button type="button" disabled={working || busy} onClick={() => {
          if (connected) {setReview(review === "brief" ? null : "brief");setApproved("");}
          else {
            closeBrief();
            navigate("Data & settings", "security");
            requestAnimationFrame(() => document.getElementById("ledger-sync")?.focus());
          }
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
