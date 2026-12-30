import {useEffect, useMemo, useRef, useState} from "react";
import {base64, decodeStatementFile, detectStatementAccount, download, importStatement, type Staged} from "../lib/files";
import {merchantKey, readPdf, rowKey, statementCsvFromText, statementDraft, type DocumentKind, type ExtractedDocument} from "../lib/documents";
import {rememberedCollections, suggestedCollection} from "../lib/finance-answers";
import {field, minor, money, row, rows, type Ledger} from "../lib/ledger";
import {commitDeviceUpdate, deviceRecord, prepareDeviceUpdate, readDeviceState} from "../lib/vault";
import type {FeatureProps} from "./feature-ui";
import {FileIntake, PdfUnlock} from "./file-intake";
import {Icon} from "./icons";

type Batch = ExtractedDocument & {staged?: Staged[]; outcomes?: Record<string, string>; at?: string};
type PasswordRequest = {name: string; wrong: boolean; resolve: (password: string) => void; reject: () => void};
const kinds: DocumentKind[] = ["Statement", "Tax evidence", "Policy", "Portfolio"];
const statementText = (item: ExtractedDocument) => item.kind !== "Statement" ? "" :
  /\.(csv|tsv)$/i.test(item.name) ? item.pages[0] : /\.pdf$/i.test(item.name) ? statementCsvFromText(item.pages) : "";

export async function prepareDocument(scope: string, key: CryptoKey, batch: Batch, original?: ArrayBuffer, isUpload = false) {
  const {value:saved = [], version} = await readDeviceState<Batch[]>(scope, "document-index", key);
  const previous = saved.find(item => item.id === batch.id);
  if (isUpload && previous) throw Error("This file is already in Documents.");
  if (saved.length >= 100 && !previous) throw Error("This device library supports up to 100 documents.");
  if (previous?.accountId && previous.accountId !== batch.accountId) throw Error("This statement is assigned to another account.");
  const outcomes = {...previous?.outcomes, ...batch.outcomes};
  const merged = {...batch, outcomes, staged:batch.staged?.filter(line => !outcomes[rowKey(line)])};
  const next = [merged,...saved.filter(item => item.id !== batch.id)];
  const update = await prepareDeviceUpdate(scope,key,"document-index",version,next,
    original ? {id:batch.id, data:base64(new Uint8Array(original))} : undefined);
  return {next, update};
}

export function documentDigest(bytes: ArrayBuffer) {
  return crypto.subtle.digest("SHA-256",bytes).then(hash => Array.from(new Uint8Array(hash),
    byte => byte.toString(16).padStart(2,"0")).join(""));
}

export function useDocumentIndex(scope: string, key: CryptoKey) {
  const [entries, setEntries] = useState<Batch[]>([]);
  useEffect(() => {
    let active = true, revision = 0;
    const refresh = () => {
      const request = ++revision;
      void deviceRecord<Batch[]>(scope, "document-index", key).then(items => {
        if (active && revision === request) setEntries(items ?? []);
      }).catch(() => {if (active && revision === request) setEntries([]);});
    };
    refresh();
    window.addEventListener("atlas-documents-changed", refresh);
    return () => {active = false;window.removeEventListener("atlas-documents-changed", refresh);};
  }, [scope,key]);
  return entries;
}

function pendingRows(batch: Batch, posted: Set<string>) {
  return batch.staged?.filter(line => !batch.outcomes?.[rowKey(line)] && !posted.has(rowKey(line))) ?? [];
}

export function StatementQueue({scope, vaultKey, ledger, onOpen}: {
  scope: string;
  vaultKey: CryptoKey;
  ledger: Ledger;
  onOpen: (id: string) => void;
}) {
  const documents = useDocumentIndex(scope, vaultKey);
  const queue = useMemo(() => {
    const posted = new Set(ledger.transactions.map(entry => field(entry, "importRowKey")));
    return documents.filter(batch => batch.kind === "Statement").map(batch => ({
      batch,
      remaining: pendingRows(batch, posted).length
    })).filter(({batch, remaining}) => remaining > 0 || (!batch.staged && statementText(batch)));
  }, [documents, ledger.transactions]);
  if (!queue.length) return null;
  return <section className="panel atlas-statement-queue">
    <h2>Statements to review</h2>
    {queue.map(({batch, remaining}) => <button key={batch.id} type="button" onClick={() => onOpen(batch.id)}>
      <span>{batch.name}<small>{remaining ? remaining + (remaining === 1 ? " row" : " rows") : "Choose an account"}</small></span>
      <span>Resume review <Icon name="right" /></span>
    </button>)}
  </section>;
}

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
        const pages = isPdf ? await readPdf(bytes.slice(0), wrong => new Promise((resolve, reject) => {
          if (!alive.current) {reject(Error("File closed."));return;}
          const request = {name: file.name, wrong, resolve, reject: () => reject(Error("Document skipped."))};
          pending.current = request;
          setPassword(request);
        })) : [decodeStatementFile(bytes)];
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
          kind === "Statement" && !csv ? file.name + " saved for review. Use its CSV export to reconcile transactions." : file.name + " processed on this device.");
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
    <fieldset disabled={working || busy} className="atlas-intake-options"><label>Document type<select value={kind} onChange={event => setKind(event.target.value as DocumentKind)}>
      {kinds.map(value => <option key={value}>{value}</option>)}</select></label>
      {kind === "Statement" && <label>Statement account<select value={account} onChange={event => setAccount(event.target.value)}>
        <option value="">Assign later</option>{ledger.accounts.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>}
    </fieldset>
    <small className="muted">Files stay encrypted on this device. If a PDF is locked, we ask for its password before reading it.</small>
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
