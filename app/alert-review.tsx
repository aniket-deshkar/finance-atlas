"use client";
import {useEffect, useState} from "react";
import {parseFinancialAlert, type AlertSuggestion} from "../lib/alert-parser";
import {isAndroid, readAndroidMessages} from "../lib/android";
import {mapTransactionMessage, type MessageDraft} from "../lib/message-import";
import {downloadGmailAttachment, fetchGmailBankAlerts, googleWorkspaceAvailable, type GmailAttachmentMeta} from "../lib/google-workspace";
import {kinds, minor, money} from "../lib/ledger";
import {Icon} from "./icons";

export function AlertReview({useSuggestion, recorded}: {useSuggestion: (value: AlertSuggestion | MessageDraft) => void; recorded: readonly string[]}) {
  const [text, setText] = useState(""), [suggestion, setSuggestion] = useState<AlertSuggestion | MessageDraft | null>(null), [error, setError] = useState("");
  const [drafts, setDrafts] = useState<MessageDraft[]>([]), [status, setStatus] = useState("");
  const [inbox, setInbox] = useState(false), [working, setWorking] = useState(false);
  useEffect(() => {if (isAndroid()) void readAndroidMessages("messageInfo").then(result => setInbox(result.inbox)).catch(() => {});}, []);
  const [attachments, setAttachments] = useState<GmailAttachmentMeta[]>([]);
  async function load(action: "sharedMessage" | "scanInbox") {
    setWorking(true);setStatus("");setError("");setDrafts([]);
    try {
      const result = await readAndroidMessages(action);
      const parsed = (await Promise.all(result.messages.map(mapTransactionMessage))).filter((draft): draft is MessageDraft => Boolean(draft));
      const unique = [...new Map(parsed.map(draft => [draft.fingerprint,draft])).values()].filter(draft => !recorded.includes(draft.fingerprint));
      setDrafts(unique);
      setStatus(result.status || (unique.length ? `${unique.length} ${unique.length === 1 ? "message" : "messages"} ready to review.` : "No new supported transaction messages found."));
    } catch (problem) {setError(problem instanceof Error ? problem.message : "Could not read the selected messages.");}
    finally {setWorking(false);}
  }
  async function loadGmail() {
    setWorking(true);setStatus("");setError("");setDrafts([]);setAttachments([]);
    try {
      const result = await fetchGmailBankAlerts(AbortSignal.timeout(45_000));
      const parsed = (await Promise.all(result.messages.map(mapTransactionMessage))).filter((draft): draft is MessageDraft => Boolean(draft));
      const unique = [...new Map(parsed.map(draft => [draft.fingerprint, draft])).values()].filter(draft => !recorded.includes(draft.fingerprint));
      setDrafts(unique);
      setAttachments(result.attachments ?? []);
      setStatus(unique.length || (result.attachments?.length ?? 0) > 0
        ? `Found ${unique.length} alert(s) and ${result.attachments?.length ?? 0} statement attachment(s) from ${result.email || "Gmail"}.`
        : `No new supported transaction alerts found in ${result.email || "Gmail"}.`);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not read Gmail transaction alerts.");
    } finally {
      setWorking(false);
    }
  }
  return <div className="atlas-alert-review">
    {isAndroid() && <div className="stack"><p className="muted">Share a transaction SMS to Finance Atlas from your messaging app, then load it here. Messages are processed on this phone.</p>
      <div className="button-row"><button type="button" disabled={working} onClick={() => void load("sharedMessage")}>Load shared message</button>
        {inbox && <button type="button" disabled={working} onClick={() => void load("scanInbox")}>Scan recent bank SMS</button>}</div>
    </div>}
    {googleWorkspaceAvailable() && <div className="stack">
      <p className="muted">Scan recent bank, card, or UPI alert emails from your connected Gmail.</p>
      <div className="button-row"><button type="button" disabled={working} onClick={() => void loadGmail()}><Icon name="mail" /><span>{working ? "Scanning Gmail…" : "Scan Gmail alerts"}</span></button></div>
    </div>}
    {status && <p role="status">{status}</p>}
    {drafts.map(draft => <div className="statement-review" key={draft.fingerprint}><strong>{kinds[draft.type || "expense"]} · {money(minor(Number(draft.amount)))}</strong>
      <p>{draft.date || "Choose date"}{draft.dateFromInbox && " (Alert receipt date)"}{draft.accountHint && " · Ending " + draft.accountHint}</p>
      <button type="button" onClick={() => useSuggestion(draft)}>Review transaction</button></div>)}
    {attachments.map(att => <div className="statement-review" key={`${att.messageId}:${att.attachmentId}`}>
      <strong>Statement · {att.filename}</strong>
      <p>{att.subject}{att.receivedAt ? ` · ${att.receivedAt.slice(0, 10)}` : ""}</p>
      <button type="button" disabled={working} onClick={async () => {
        setWorking(true);setError("");
        try {
          const file = await downloadGmailAttachment(att, AbortSignal.timeout(45_000));
          const url = URL.createObjectURL(file);
          const link = document.createElement("a");
          link.href = url;link.download = file.name;link.click();
          URL.revokeObjectURL(url);
          setStatus(`Downloaded ${file.name}. Open Documents or Reconciliation to import and parse it locally.`);
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : "Could not download attachment.");
        } finally {setWorking(false);}
      }}>Download statement</button>
    </div>)}
    <p className="muted">Paste one transaction alert to review it on this device.</p>
    <label>Alert text<textarea value={text} maxLength={8000} rows={4} onChange={event => {setText(event.target.value);setSuggestion(null);setError("");}} /></label>
    <div className="button-row section-gap"><button type="button" disabled={working} onClick={async () => {
      setWorking(true);
      try {
        const parsed = parseFinancialAlert(text);
        const draft = await mapTransactionMessage({body:text});
        if (draft && recorded.includes(draft.fingerprint)) throw Error("This message is already linked to a recorded transaction.");
        setSuggestion(draft || parsed);setError("");
      }
      catch (problem) {setSuggestion(null);setError(problem instanceof Error ? problem.message : "Could not review this alert.");}
      finally {setWorking(false);}
    }}>Review alert</button><button type="button" onClick={() => {setText("");setSuggestion(null);setError("");}}>Clear</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {suggestion && <div className="editor-note"><strong>Suggested fields</strong><p>{suggestion.type || "Type not identified"} · {suggestion.amount ? "₹" + suggestion.amount : "Amount not identified"} · {suggestion.date || "Date not identified"}{suggestion.accountHint && " · Account ending " + suggestion.accountHint}</p>
      <ul>{suggestion.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      {suggestion.uncertainStatus && <p>Suggestions cannot be applied for a pending, failed, reversed or due notice. Confirm the actual transaction first.</p>}
      <button type="button" disabled={suggestion.uncertainStatus} onClick={() => {useSuggestion(suggestion);setText("");setSuggestion(null);}}>Use these suggestions</button></div>}
  </div>;
}
