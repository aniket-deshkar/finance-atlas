import {useEffect, useMemo, useRef, useState} from "react";
import {decodeStatementFile, detectStatementAccount, download, importStatement, type Staged} from "../lib/files";
import {merchantKey, readPdf, rowKey, statementDraft, type DocumentKind} from "../lib/documents";
import {rememberedCollections, suggestedCollection} from "../lib/finance-answers";
import {field, minor, money, row, rows} from "../lib/ledger";
import {downloadGmailAttachment, fetchGmailBankAlerts, googleWorkspaceAvailable, type GmailAttachmentMeta} from "../lib/google-workspace";
import {addSavedPdfPassword, candidatePdfPasswords, removeSavedPdfPassword, savedPdfPasswords, unlockPdfWithSavedPasswords} from "../lib/pdf-passwords";
import {commitDeviceUpdate, deviceRecord} from "../lib/vault";
import type {FeatureProps} from "./feature-ui";
import {FileIntake, PdfUnlock} from "./file-intake";
import {Icon} from "./icons";
import {documentDigest, pendingRows, prepareDocument, statementText, type Batch} from "./document-index";

type PasswordRequest = {name: string; wrong: boolean; resolve: (password: string) => void; reject: () => void};
const kinds: DocumentKind[] = ["Statement", "Tax evidence", "Policy", "Portfolio"];

export function DocumentsView({ledger, save, asOf, busy, vaultKey, scope, onReference, initialDocument}: FeatureProps & {
  vaultKey: CryptoKey; scope: string; onReference?: (document: Batch) => void; initialDocument?: string;
}) {
  const [documents, setDocuments] = useState<Batch[]>([]);
  const [doc, setDoc] = useState<Batch | null>(null);
  const [kind, setKind] = useState<DocumentKind>("Statement");
  const [account, setAccount] = useState(ledger.accounts.length === 1 ? ledger.accounts[0].id : "");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [reading, setReading] = useState("");
  const uploading = useRef(false);
  const [password, setPassword] = useState<PasswordRequest | null>(null);
  const pending = useRef<PasswordRequest | null>(null);
  const alive = useRef(true);
  const indexRef = useRef<Batch[]>([]);
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const [approved, setApproved] = useState<string[]>([]);
  const [acceptedCollections, setAcceptedCollections] = useState<Record<string, string>>({});
  const [gmailAttachments, setGmailAttachments] = useState<GmailAttachmentMeta[]>([]);
  const [gmailScanning, setGmailScanning] = useState(false);
  const gmailEnabled = googleWorkspaceAvailable() && row(ledger.settings.integrations).gmailSync !== false;
  const collections = useMemo(() => rememberedCollections(ledger), [ledger]);
  useEffect(() => {
    alive.current = true;
    let revision = 0;
    const refresh = (initial = false) => {
      const request = ++revision;
      void deviceRecord<Batch[]>(scope, "document-index", vaultKey).then(value => {
        if (!alive.current || revision !== request) return;
        indexRef.current = value ?? [];setDocuments(indexRef.current);
        if (initial) {
          const selected = indexRef.current.find(document => document.id === initialDocument) ?? null;
          setDoc(selected);
          if (selected?.accountId) setAccount(selected.accountId);
        }
      }).catch(() => {if (alive.current && revision === request) setMessage("Could not unlock local documents.");});
    };
    const changed = () => refresh();
    refresh(true);window.addEventListener("atlas-documents-changed",changed);
    return () => {alive.current = false;pending.current?.reject();pending.current = null;
      window.removeEventListener("atlas-documents-changed",changed);};
  }, [scope, vaultKey, initialDocument]);

  async function upload(files: File[]) {
    if (uploading.current || working || busy) return;
    uploading.current = true;
    setWorking(true);setMessage("");setApproved([]);setAcceptedCollections({});
    const results: string[] = [];
    for (const file of files) {
      if (!alive.current) break;
      setReading(file.name);
      try {
        if (file.size > 12_000_000 || !/\.(csv|tsv|pdf|txt)$/i.test(file.name)) throw Error("Choose a CSV, TSV, TXT or PDF up to 12 MB.");
        const bytes = await file.arrayBuffer();
        const id = await documentDigest(bytes);
        const previous = indexRef.current.find(item => item.id === id);
        if (previous) {setDoc(previous);results.push(file.name + " is already in Documents.");continue;}
        if (indexRef.current.length >= 100) throw Error("This device library supports up to 100 documents.");
        const isPdf = /\.pdf$/i.test(file.name);
        const candidates = isPdf ? candidatePdfPasswords(ledger, {accountId: account, filename: file.name}) : [];
        let autoUnlockedPdf = false;
        const pages = isPdf ? await (async () => {
          const unlocked = await unlockPdfWithSavedPasswords(bytes.slice(0), candidates, wrong => new Promise((resolve, reject) => {
            if (!alive.current) {reject(Error("File closed."));return;}
            const request = {name: file.name, wrong, resolve, reject: () => reject(Error("Document skipped."))};
            pending.current = request;
            setPassword(request);
          }), readPdf);
          autoUnlockedPdf = unlocked.autoUnlocked;
          return unlocked.pages;
        })() : [decodeStatementFile(bytes)];
        if (!alive.current) break;
        if (pages.reduce((size, page) => size + page.length, 0) > 750_000) throw Error("Split this document into smaller files.");
        const detected = kind === "Statement" && !account ? detectStatementAccount(file.name, isPdf ? pages.join("\n") : pages[0], ledger) : null;
        const targetAccount = account || detected?.accountId || "";
        const record = {id, name:file.name,kind,pages,date:asOf,accountId:targetAccount};
        const csv = statementText(record);
        let staged: Staged[] | undefined;
        if (kind === "Statement" && csv && targetAccount) {
          try {staged = statementDraft(ledger, csv, targetAccount, asOf, undefined, undefined, issues => {
            if (issues.length) results.push(file.name + " · " + issues.length + (issues.length === 1 ? " row needs" : " rows need") + " correction. " + issues[0]);
          });}
          catch (error) {results.push(error instanceof Error ? error.message : "Review the statement format.");}
        }
        const {next,update} = await prepareDocument(scope,vaultKey,{...record,staged},bytes,true);
        if (!alive.current) break;
        await commitDeviceUpdate(update);
        indexRef.current = next;
        if (alive.current) {setDocuments(next);setDoc(next[0]);}
        results.push(!pages.some(Boolean) ? file.name + " has no selectable text. Use a CSV or enter the records manually." :
          kind === "Statement" && !csv ? file.name + " saved for review. Use its CSV export to reconcile transactions." :
          file.name + (autoUnlockedPdf ? " unlocked automatically with saved password and processed on this device." : " processed on this device."));
      } catch (error) {results.push(file.name + " · " + (error instanceof Error ? error.message : "Could not read file."));}
      finally {pending.current = null;if (alive.current) setPassword(null);}
    }
    uploading.current = false;
    if (alive.current) {setWorking(false);setReading("");setMessage(results.join(" "));}
  }

  function prepareReview(batch: Batch) {
    const target = batch.accountId || account;
    if (!target) {setMessage("Choose a statement account to preview transactions.");return;}
    try {
      const staged = statementDraft(ledger, statementText(batch), target, asOf, undefined, batch.statementMapping,
        issues => setMessage(issues.length ? issues[0] : "Transactions are ready for review."));
      setDoc({...batch, accountId:target, staged});setApproved([]);setAcceptedCollections({});
    } catch (error) {setMessage(error instanceof Error ? error.message : "Could not map statement rows.");}
  }

  async function reconcile(batch: Batch, mode: "auto" | "review") {
    const target = batch.accountId || account;
    if (!target) {setMessage("Select the statement account.");return;}
    setWorking(true);setMessage("");
    try {
      const amounts = (value: string) => /^-?\d+(\.\d{1,2})?$/.test(value.trim()) ? minor(Number(value)) : NaN;
      const verification = opening && closing ? {opening: amounts(opening), closing: amounts(closing)} : undefined;
      let final = batch;
      let issues: string[] = [];
      const saved = await save(current => {
        const csv = statementText(batch);
        const draft = statementDraft(current, csv, target, asOf, mode === "auto" ? verification : undefined, batch.statementMapping,
          problems => {issues = problems;});
        if (mode === "auto" && issues.length) throw Error("Automatic posting is paused because some rows could not be read. Review the valid rows separately.");
        const outcomes = {...batch.outcomes};
        const existing = new Set(current.transactions.map(entry => field(entry, "importRowKey")).filter(Boolean));
        const entries = draft.filter(line => !existing.has(rowKey(line)) && !outcomes[rowKey(line)]).map(line => {
          const key = rowKey(line);
          const selected = !line.match && !line.possible && (mode === "auto" ? line.selected : approved.includes(key));
          if (selected || line.match) outcomes[key] = line.match || line.entry.id;
          const collection = selected && mode === "review" && line.entry.type === "expense" ? acceptedCollections[key] : undefined;
          return {...line, selected, entry: {...line.entry, collection, importRowKey: key, importDocumentId: batch.id}};
        });
        final = {...batch, accountId: target, staged: draft.filter(line => !existing.has(rowKey(line)) && !outcomes[rowKey(line)]), outcomes, at: new Date().toISOString()};
        if (!entries.some(line => line.selected || line.match)) return current;
        return importStatement(current, entries, batch.name, "", asOf, false);
      }, true, async () => (await prepareDocument(scope,vaultKey,final)).update);
      if (saved) {
        setDoc(final);setApproved([]);setAcceptedCollections({});
        setMessage(issues.length ? "Reconciliation finished for the reviewed rows. " + issues.length + " unreadable rows were excluded." :
          "Reconciliation finished. Review any unmatched rows below.");
      }
    } catch (error) {setMessage(error instanceof Error ? error.message : "Could not reconcile this statement.");}
    finally {setWorking(false);}
  }

  const posted = useMemo(() => new Set(ledger.transactions.map(entry => field(entry, "importRowKey"))), [ledger.transactions]);
  const unread = doc ? pendingRows(doc, posted) : [];
  const ready = unread.filter(line => !line.match && !line.possible);
  return <section className="panel atlas-docs stack"><div className="panel-head"><h2>Import documents</h2>
    <button disabled={!documents.length} onClick={() => download("Finance_Atlas_Extracted_Documents.json", JSON.stringify(documents.map(item => ({
      id: item.id, name: item.name, kind: item.kind, date: item.date, accountId: item.accountId, outcomes: item.outcomes
    })), null, 2))}>Export document index</button></div>
    <FileIntake label="Add financial documents" accept=".pdf,.csv,.tsv,.txt" format="Drop up to 10 files here · PDF, CSV, TSV or TXT · 12 MB each"
      disabled={working || busy} multiple onFiles={files => void upload(files)} onError={setMessage} />
    {gmailEnabled && <div className="stack">
      <div className="button-row">
        <button type="button" disabled={working || busy || gmailScanning} onClick={async () => {
          setGmailScanning(true);setMessage("");
          try {
            const res = await fetchGmailBankAlerts(AbortSignal.timeout(45_000));
            if (!alive.current) return;
            setGmailAttachments(res.attachments);
            setMessage(res.attachments.length
              ? `Found ${res.attachments.length} statement attachment(s) in ${res.email || "Gmail"}. Choose one to import locally.`
              : `No PDF, CSV, TSV, or TXT statement attachments found in recent emails (${res.email || "Gmail"}).`);
          } catch (err) {
            if (alive.current) setMessage(err instanceof Error ? err.message : "Could not scan Gmail attachments.");
          } finally {
            if (alive.current) setGmailScanning(false);
          }
        }}>
          <Icon name="mail" /><span>{gmailScanning ? "Scanning Gmail…" : "Fetch statements from Gmail"}</span>
        </button>
      </div>
      {gmailAttachments.length > 0 && <ul className="attention-items">
        {gmailAttachments.map(att => <li key={`${att.messageId}:${att.attachmentId}`} className="atlas-brief-item">
          <div>
            <strong>{att.filename}</strong>
            <p className="muted">{att.subject}{att.receivedAt ? ` · ${att.receivedAt.slice(0, 10)}` : ""}</p>
          </div>
          <button type="button" disabled={working || busy || gmailScanning} onClick={async () => {
            setGmailScanning(true);setMessage("");
            try {
              const file = await downloadGmailAttachment(att, AbortSignal.timeout(45_000));
              if (!alive.current) return;
              setGmailScanning(false);
              await upload([file]);
            } catch (err) {
              if (alive.current) {
                setMessage(err instanceof Error ? err.message : "Could not download Gmail attachment.");
                setGmailScanning(false);
              }
            }
          }}>
            <Icon name="download" /><span>Import statement</span>
          </button>
        </li>)}
      </ul>}
    </div>}
    <fieldset disabled={working || busy} className="atlas-intake-options"><label>Document type<select value={kind} onChange={event => setKind(event.target.value as DocumentKind)}>
      {kinds.map(value => <option key={value}>{value}</option>)}</select></label>
      {kind === "Statement" && <label>Statement account<select value={account} onChange={event => setAccount(event.target.value)}>
        <option value="">Assign later</option>{ledger.accounts.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>}
    </fieldset>
    <small className="muted">Files stay encrypted on this device. Saved statement PDF passwords unlock matching files automatically before prompting.</small>
    <details className="settings-disclosure">
      <summary>Saved PDF passwords for hands-free unlock ({savedPdfPasswords(ledger).length}) <Icon name="down" /></summary>
      <p className="muted">Stored inside your AES-256-GCM encrypted vault. Matching statement PDFs unlock automatically without prompting.</p>
      <form className="filter-row" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const label = String(data.get("pdfLabel") || "");
        const pwd = String(data.get("pdfPass") || "");
        const accountId = String(data.get("pdfAccount") || "");
        const matchHint = String(data.get("pdfHint") || "");
        try {
          const ok = await save(s => addSavedPdfPassword(s, {label, password: pwd, accountId, matchHint}));
          if (ok) {form.reset();setMessage("Saved encrypted PDF password for hands-free statement unlocking.");}
        } catch (err) {
          setMessage(err instanceof Error ? err.message : "Could not save PDF password.");
        }
      }}>
        <label>Label<input name="pdfLabel" required maxLength={80} placeholder="e.g. HDFC Statement DOB" /></label>
        <label>Password<input name="pdfPass" type="password" required maxLength={128} autoComplete="off" /></label>
        <label>Account (optional)<select name="pdfAccount" defaultValue=""><option value="">Any account</option>
          {ledger.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>Filename/bank keyword (optional)<input name="pdfHint" maxLength={80} placeholder="e.g. hdfc, icici, pixel" /></label>
        <button type="submit" disabled={busy || working}>Save PDF password</button>
      </form>
      {savedPdfPasswords(ledger).length > 0 && <div className="atlas-security-list">
        {savedPdfPasswords(ledger).map(entry => <div className="atlas-security-subitem" key={entry.id}>
          <span><strong>{entry.label}</strong>{entry.matchHint ? ` · matches "${entry.matchHint}"` : ""}{entry.accountId ? ` · ${ledger.accounts.find(a => a.id === entry.accountId)?.name || "Account"}` : ""}</span>
          <button type="button" disabled={busy || working} onClick={() => void save(s => removeSavedPdfPassword(s, entry.id))}>Remove</button>
        </div>)}
      </div>}
    </details>
    {password && <PdfUnlock key={password.name + password.wrong} filename={password.name} wrong={password.wrong}
      onUnlock={value => {pending.current = null;setPassword(null);password.resolve(value);}}
      onSkip={() => {pending.current = null;setPassword(null);password.reject();}} />}
    <p role="status" className="atlas-import-status">{working && !password ? <><span className="atlas-pulse" aria-hidden="true"><i /><i /><i /></span>{reading ? "Reading " + reading + "…" : "Checking statement…"}</> : message}</p>
    {documents.length > 0 && <label>Document library<select value={doc?.id || ""} onChange={event => {
      setDoc(documents.find(item => item.id === event.target.value) ?? null);setApproved([]);setAcceptedCollections({});setOpening("");setClosing("");
    }}><option value="">Choose a document</option>
      {documents.map(item => <option value={item.id} key={item.id}>{item.kind} · {item.name}</option>)}</select></label>}
    {doc && <div className="stack"><h3>{doc.name}</h3>
      <button disabled={working} onClick={async () => {
        try {
          const encoded = await deviceRecord<string>(scope,"original-" + doc.id,vaultKey);
          if (!encoded || !alive.current) return;
          download(doc.name,new Blob([Uint8Array.from(atob(encoded), character => character.charCodeAt(0))]));
        } catch {if (alive.current) setMessage("The encrypted original could not be read.");}
      }}>Save a copy of the original</button>
      {onReference && <button onClick={() => onReference(doc)}>Reference extracted figures in Assistant</button>}
      {statementText(doc) && <>
        {!doc.staged && <button type="button" disabled={busy || working} onClick={() => prepareReview(doc)}>Preview transactions</button>}
        <details className="atlas-verified-rules"><summary><span>Apply verified posting rules</span><Icon name="down" className="atlas-summary-caret" /></summary>
        <div className="filter-row"><label>Opening balance ₹<input inputMode="decimal" value={opening} onChange={event => setOpening(event.target.value)} /></label>
          <label>Closing balance ₹<input inputMode="decimal" value={closing} onChange={event => setClosing(event.target.value)} /></label></div>
        <button disabled={busy || working || !opening || !closing} onClick={() => void reconcile(doc, "auto")}>Match and apply verified rules</button></details>
        {unread.length > 0 && <><div className="atlas-review-toolbar"><strong>{ready.length} ready to review</strong>
          <button type="button" disabled={busy || working || !ready.length} onClick={() => setApproved(ready.map(rowKey))}>Select ready rows</button></div>
          <div className="atlas-context">{unread.map(line => {
            const key = rowKey(line);
            const suggestion = !line.possible && !line.match && suggestedCollection(line.entry, collections);
            const tagged = Boolean(acceptedCollections[key]);
            return <div key={key}><label>
              <input type="checkbox" disabled={busy || working || Boolean(line.possible || line.match)} checked={approved.includes(key)}
                onChange={event => setApproved(values => event.target.checked ? [...values, key] : values.filter(value => value !== key))} />
              {line.entry.date} · {line.entry.note} · {money(Math.abs(line.signed))}{line.possible ? " · Check for a matching transfer or repayment in Reconciliation" : ""}
            </label>{suggestion && <button type="button" aria-pressed={tagged} disabled={busy || working}
              onClick={() => setAcceptedCollections(values => ({...values, [key]: tagged ? "" : suggestion}))}>
              {tagged ? "Added to #" : "Add to #"}{suggestion}</button>}</div>;
          })}</div><button disabled={busy || working || !approved.length} onClick={() => void reconcile(doc, "review")}>Post selected rows</button></>}
      </>}
      <details><summary><span>View extracted text</span><Icon name="down" className="atlas-summary-caret" /></summary><div className="atlas-document-preview" data-sensitive>
        {doc.pages.slice(0, 20).map((page, index) => <div key={index}><strong>{doc.pages.length > 1 && "Page " + (index + 1)}</strong>{page.slice(0, 6000)}{"\n"}</div>)}
      </div></details>
    </div>}
  </section>;
}

export function AutomationSettings({ledger, save, busy}: FeatureProps) {
  const [account, setAccount] = useState("");
  const current = row(row(ledger.settings.statementAutomation)[account]);
  const [note, setNote] = useState("");
  const [type, setType] = useState("expense");
  const categories = type === "income" ? ledger.categories.income : ledger.categories.expense;
  return <section className="panel stack"><h2>Statement automation</h2>
    <details><summary><span>Transaction messages</span><Icon name="down" className="atlas-summary-caret" /></summary><p className="muted">Review a pasted payment alert when adding a transaction. On Android you can also share a message from your messaging app. The inbox edition offers a one-time scan of recent bank alerts if Android grants access.</p></details>
    <label>Bank account<select value={account} onChange={event => setAccount(event.target.value)}><option value="">Choose account</option>
      {ledger.accounts.filter(item => item.type === "bank").map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
    {account && <>
      <label className="checkbox"><input type="checkbox" checked={current.enabled === true} disabled={busy} onChange={event => {
        const enabled = event.target.checked;
        void save(s => ({...s, settings: {...s.settings, statementAutomation: {...row(s.settings.statementAutomation), [account]: {...current, enabled}}}}));
      }} />Auto-post verified entries</label>
      <p className="muted">Automatic posting uses the Date, Description, Debit, Credit, Balance CSV layout with verified opening and closing balances.</p>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        const category = String(new FormData(event.currentTarget).get("category") || "");
        if (!merchantKey(note) || !categories.includes(category)) return;
        void save(s => {
          const settings = row(s.settings.statementAutomation), previous = row(settings[account]);
          const rules = rows(previous.rules).filter(rule => rule.note !== merchantKey(note) || rule.type !== type);
          return {...s, settings: {...s.settings, statementAutomation: {...settings, [account]: {...previous, rules: [...rules, {note: merchantKey(note), type, category}]}}}};
        });
      }}><div className="filter-row">
        <label>Exact statement description<input required maxLength={160} value={note} onChange={event => setNote(event.target.value)} /></label>
        <label>Type<select value={type} onChange={event => setType(event.target.value)}><option value="expense">Expense</option><option value="income">Income</option></select></label>
        <label>Category<select key={type} name="category">{categories.map(category => <option key={category}>{category}</option>)}</select></label></div>
        <button disabled={busy}>Save confirmed rule</button>
      </form>
      {rows(current.rules).map(rule => <div className="button-row" key={field(rule,"note") + rule.type}><span>{field(rule,"note")} · {field(rule,"category")}</span>
        <button disabled={busy} onClick={() => void save(s => {
          const settings = row(s.settings.statementAutomation), previous = row(settings[account]);
          return {...s, settings: {...s.settings, statementAutomation: {...settings, [account]: {...previous,
            rules: rows(previous.rules).filter(item => item.note !== rule.note || item.type !== rule.type)}}}};
        })}>Remove rule</button></div>)}
    </>}
  </section>;
}
