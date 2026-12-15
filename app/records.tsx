"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Switch } from "@chakra-ui/react";
import { useReducedMotion } from "motion/react";
import { SlidingTabs, StatusBadge } from "./components-21st";
import { addEntry, balance, field, hasReversal, minor, money, monthLabel, monthShift, row, rows, type Entry, type Ledger, type Row } from "../lib/ledger";
import { cardCycle, cardUsage, cashMetrics, categoryActual, debtRows, matchRecordedBills, netPosition, reconcileBalance,
  repeatingPayments, settingsV6, simulateDebt, sum } from "../lib/finance";
import { attachReceipt, base64, csvEncode, decodeStatementFile, detectStatementAccount, download, importStatement, inferStatementDateOrder, inferStatementRowSuggestion, receiptArchive, reviewStatement, statementColumns, statementMatches, unbase64, type Staged, type StatementColumns } from "../lib/files";
import { accountName, amount, Check, dateText, Editor, Input, Panel, Select, Stats, Table, value, type FeatureProps } from "./feature-ui";
import { createRecoverySlot, deriveKey, deviceBackupLimit, deviceRecord, exportDeviceRecords, forgetSession, generateStrongPassphrase, hasDeviceRecords, hasRecoverySlot, openEncryptedBackup, removeRecoverySlot, restoreDeviceRecords, serializeEnvelope, snapshots, type Envelope } from "../lib/vault";
import { enrollPasskey, getEnrolledPasskey, passkeySupported, removePasskey, type PasskeySlot } from "../lib/passkey";
import { documentDigest, saveDocumentIndex } from "./documents";
import { readPdf, rowKey, statementCsvFromText } from "../lib/documents";
import type { BackupControls } from "./backup";
import { layouts, navGroups, viewIds, views, widgets } from "../lib/navigation";
import { auditWorkbook } from "../lib/reports";
import {FileIntake, PdfUnlock} from "./file-intake";
import {collectionTag, rememberedCollections, suggestedCollection, transactionTags} from "../lib/finance-answers";
import type {SettingsGroup} from "./settings";
import { Icon } from "./icons";

export function DebtView(props: FeatureProps) {
  const {ledger, asOf, save, busy} = props;
  const [editing, setEditing] = useState<Row | null>(null);
  const debts = debtRows(ledger, asOf), cards = ledger.accounts.filter(a => a.type === "credit"), extra = minor(Number(ledger.settings.debtExtra) || 0);
  const snowball = simulateDebt(debts, extra, "snowball"), avalanche = simulateDebt(debts, extra, "avalanche");
  return <div className="stack"><Stats items={[["Known outstanding debt", sum(debts.filter(d => d.known).map(d => Number(d.balance)))],
    ["Principal balances missing", String(debts.filter(d => !d.known).length)], ["Reserved card EMI principal", sum(cards.map(a => cardUsage(ledger, a, asOf).reserved))]]} />
    <Panel title="Credit cards & utilization"><Table headers={["Card", "Outstanding", "EMI limit reserved", "Estimated total used", "Available", "Utilization"]}>
      {cards.map(card => {const usage = cardUsage(ledger, card, asOf);return <tr key={card.id}><td>{card.name}</td><td>{money(usage.owed)}</td><td>{money(usage.reserved)}
        <small>{usage.thirdParty ? money(usage.thirdParty) + " for others" : ""}</small></td><td>{money(usage.used)}</td><td>{usage.limit ? money(usage.available) : "Set limit"}</td><td>{usage.utilization === null ? "—" : usage.utilization.toFixed(1) + "%"}</td></tr>;})}
    </Table><p className="muted">Future card EMI principal is an estimate of blocked credit limit. Card repayments reduce actual outstanding. Card interest varies and is excluded from fixed-rate payoff simulations.</p></Panel>
    <Panel title="Bank loans & manual debts" action={<button className="primary" aria-label="+ Add manual debt" onClick={() => setEditing({})}><Icon name="plus" /><span>Add manual debt</span></button>}>
      <Table headers={["Debt", "Outstanding principal", "Remaining installments", "APR / minimum", ""]}>{debts.filter(d => d.source !== "Credit card").map(d =>
        <tr key={field(d, "id")}><td>{field(d, "name")}<small>{field(d, "source")}</small></td><td>{d.known ? money(Number(d.balance)) : d.hasPrincipal ? (d.snapshotDate ? "Not available for this date" : "Date unknown — refresh balance") : "Principal not entered"}
          {typeof d.snapshotDate === "string" && d.snapshotDate && <small>Balance recorded {dateText(d.snapshotDate)}</small>}</td>
          <td>{typeof d.remainingInstallments === "number" ? money(d.remainingInstallments) : "—"}</td><td>{d.apr === null || d.apr === undefined ? "APR unset" : String(d.apr) + "%"}
            <small>{typeof d.minPay === "number" ? money(minor(d.minPay)) + " / month" : ""}</small></td><td><button onClick={() => setEditing(d)}>Update balance / terms</button></td></tr>)}
      </Table>
    </Panel>
    <Panel title="Payoff planner" subtitle="Fixed-rate bank loans and manual debts with known balances and terms">
      <form className="filter-row" onSubmit={e => {e.preventDefault();const data = new FormData(e.currentTarget);void save(s => ({...s, settings: {...s.settings, debtExtra: amount(data, "extra")}}));}}>
        <Input name="extra" label="Extra monthly payment ₹" initial={extra / 100} /><button type="submit" disabled={busy}>Recalculate</button>
      </form><div className="plan-grid">{[["Snowball", snowball], ["Avalanche", avalanche]].map(([name, calculation]) => {
        const result = calculation as typeof snowball;
        return <article key={String(name)} className="plan-card"><h3>{String(name)}</h3><strong>{result.count ? result.complete ? result.months + " months" : "Beyond 600 months" : "Add balance, APR and minimum payment"}</strong>
          <p>Estimated interest {money(result.interest)}</p><small>{result.order.map(o => o.name + " · month " + o.month).join(" → ")}</small></article>;
      })}</div>
    </Panel>
    <Panel title="Card billing windows"><Table headers={["Card", "Purchase today", "Next statement", "Payment due"]}>
      {cards.map(card => {const cycle = cardCycle(ledger, card, asOf);return <tr key={card.id}><td>{card.name}</td><td>{Math.round((Date.parse(cycle.due) - Date.parse(asOf)) / 86400000)} days to due date</td>
        <td>{cycle.statement}</td><td>{cycle.due}</td></tr>;})}</Table></Panel>
    {editing && <Editor title="Debt balance & payment terms" {...props} close={() => setEditing(null)} onSave={data => save(s => {
      const principal = amount(data, "balance"), apr = Number(value(data, "apr")), minimum = amount(data, "minimum");
      if (principal < 0 || !Number.isFinite(apr) || apr < 0 || apr > 100 || minimum < 0) throw new Error("Enter nonnegative balance and payment terms.");
      const old = rows(s.debts).find(d => editing.loanId ? d.loanId === editing.loanId : d.id === editing.id);
      const debt = {...old, id: field(old ?? {}, "id") || (editing.source === "Manual debt" ? field(editing, "id") : "") || crypto.randomUUID(),
        name: value(data, "name"), balance: principal, apr, minPay: minimum, ...(editing.loanId ? {loanId: editing.loanId} : {})};
      return {...s, debts: old ? rows(s.debts).map(d => d.id === old.id ? debt : d) : [...rows(s.debts), debt],
        settings: editing.loanId ? {...s.settings, dailyV6: {...settingsV6(s), loanPrincipal: {...row(settingsV6(s).loanPrincipal), [String(editing.loanId)]: principal},
          loanPrincipalDates: {...row(settingsV6(s).loanPrincipalDates), [String(editing.loanId)]: asOf}}} : s.settings};
    })}><Input name="name" label="Debt name" initial={field(editing, "name")} maxLength={120} />
      <Input name="balance" label="Current outstanding principal ₹" initial={editing.known ? Number(editing.balance) / 100 : ""} />
      <Input name="apr" label="Annual rate %" type="number" min={0} max={100} step="0.01" initial={Number(editing.apr) || 0} />
      <Input name="minimum" label="Minimum monthly payment ₹" initial={Number(editing.minPay) || 0} />
      <p className="editor-note">Principal is a balance from your lender, separate from remaining installments that may include interest. Refresh this balance after payments.</p>
    </Editor>}
  </div>;
}

export function InsightsView({ledger, month, asOf}: FeatureProps) {
  const metrics = cashMetrics(ledger, month, asOf), position = netPosition(ledger, asOf), repeat = repeatingPayments(ledger, asOf);
  const tags = new Map<string, {amount: number; count: number}>(), merchants = new Map<string, number>();
  for (const entry of metrics.posted) {
    const signed = entry.type === "income" || entry.type === "refund" ? -entry.signed : entry.type === "expense" ? entry.signed : 0;
    for (const tag of transactionTags(entry)) {
      const item = tags.get(tag.toLowerCase()) ?? {amount: 0, count: 0};
      item.amount += signed;item.count++;tags.set(tag.toLowerCase(), item);
    }
    if (entry.type === "expense" || entry.type === "refund") {
      const merchant = (entry.note ?? "").split(/[·|#]/)[0].trim() || entry.category || "Other";
      merchants.set(merchant, (merchants.get(merchant) ?? 0) + (entry.type === "refund" ? -entry.signed : entry.signed));
    }
  }
  return <div className="stack"><Stats items={[["Net position", position.net, position.unknown ? position.unknown + " loan principal balance(s) missing" : "Known assets less debt"],
    ["Savings rate", metrics.income ? (metrics.savings / metrics.income * 100).toFixed(1) + "%" : "No income"], ["Repeating payments / month", sum(repeat.map(r => r.monthly))], ["Annual recurring estimate", sum(repeat.map(r => r.monthly)) * 12]]} />
    <div className="plan-grid"><Panel title="What you own and owe"><dl className="compact-details"><dt>Bank & cash</dt><dd>{money(position.cash)}</dd><dt>Card credit balances</dt><dd>{money(position.cardCredits)}</dd><dt>Additional assets</dt><dd>{money(position.other)}</dd><dt>Known debts</dt><dd>{money(position.debt)}</dd>
      <dt>Goal allocations</dt><dd>{money(sum(rows(ledger.goals).filter(g => g.active !== false).map(g => minor(g.saved))))}</dd></dl></Panel>
      <Panel title="Spend by category"><Table headers={["Category", "Actual", "Budget"]}>{ledger.categories.expense.map(category => ({category, actual: categoryActual(ledger, month, "expense", category, asOf)})).filter(item => item.actual !== 0)
        .sort((a, b) => b.actual - a.actual).map(item => <tr key={item.category}><td>{item.category}</td><td>{money(item.actual)}</td><td>{money(minor(Number(row(row(ledger.budgets[month]).expense)[item.category]) || 0, 20_000_000_000))}</td></tr>)}</Table></Panel></div>
    <Panel title="Repeating payments" subtitle="All configured recurring bills and policies, with unlinked repeating descriptions shown separately">
      <Table headers={["Payment", "Account", "Frequency", "Monthly equivalent", "Source"]}>{repeat.map(item =>
        <tr key={item.id}><td>{item.name}</td><td>{accountName(ledger, item.accountId)}</td><td>{item.frequency}</td><td>{money(item.monthly)}</td><td>{item.configured ? "Recurring plan" : "Detected pattern"}</td></tr>)}</Table>
    </Panel>
    <div className="plan-grid"><Panel title="Groups & event tags"><Table headers={["Tag", "Entries", "Net spend"]}>{[...tags].map(([tag, item]) =>
      <tr key={tag}><td>{tag}</td><td>{item.count}</td><td>{money(item.amount)}</td></tr>)}</Table><p className="muted">Add #travel, #house or #event-name to group spending across categories. Entries with multiple tags appear in each group.</p></Panel>
      <Panel title="Merchant spending"><Table headers={["Merchant", "Net spend"]}>{[...merchants].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([name, amount]) =>
        <tr key={name}><td>{name}</td><td>{money(amount)}</td></tr>)}</Table></Panel></div>
    <Panel title="12-period account history"><Table headers={["Period", "Income", "Spending", "Savings", "Bank & cash less card dues"]}>
      {Array.from({length: 12}, (_, i) => monthShift(month, i - 11)).map(label => {
        const metrics = cashMetrics(ledger, label, asOf), end = metrics.end < asOf ? metrics.end : asOf;
        const cash = sum(ledger.accounts.filter(a => a.type !== "credit").map(a => balance(ledger, a, end)));
        const cards = sum(ledger.accounts.filter(a => a.type === "credit").map(a => balance(ledger, a, end)));
        return <tr key={label}><td>{monthLabel(label)}</td><td>{money(metrics.income)}</td><td>{money(metrics.spending)}</td><td>{money(metrics.savings)}</td><td>{money(cash - cards)}</td></tr>;
      })}</Table><p className="muted">Historical account positions exclude manual assets and loan principal snapshots without dated history.</p></Panel>
  </div>;
}

const mappingLabels: Record<keyof StatementColumns, string> = {
  date: "Date", note: "Description", amount: "Amount", debit: "Debit", credit: "Credit", direction: "Debit / credit indicator"
};
const transactionLabels: Record<Entry["type"], string> = {expense:"Expense", income:"Income", refund:"Refund", transfer:"Account transfer", cardPayment:"Card repayment"};

export function ReconcileView(props: FeatureProps & {scope: string; vaultKey: CryptoKey; initialAccount?: string}) {
  const {ledger, asOf, save, busy, scope, vaultKey} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [accountId, setAccountId] = useState(ledger.accounts.find(a => a.id === props.initialAccount)?.id ??
    (ledger.accounts.length === 1 ? ledger.accounts[0].id : "")), [staged, setStaged] = useState<Staged[]>([]);
  const [detectedNote, setDetectedNote] = useState("");
  const [rowFilter, setRowFilter] = useState<"all" | "ready" | "matched" | "review">("all");
  const [file, setFile] = useState<{name:string; bytes:ArrayBuffer; pages:string[]; text:string; labels:string[]} | null>(null);
  const [columns, setColumns] = useState<StatementColumns | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [password, setPassword] = useState<{name: string; wrong: boolean; resolve: (value: string) => void; cancel: () => void} | null>(null);
  const passwordRef = useRef<typeof password>(null);
  const request = useRef(0);
  const [working,setWorking] = useState(false);
  const saving = useRef(false);
  const [dateOrder, setDateOrder] = useState<"day-first" | "month-first">("day-first");
  const [amountPolarity, setAmountPolarity] = useState<"" | "credit" | "debit">("");
  const [issues, setIssues] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const collections = useMemo(() => rememberedCollections(ledger), [ledger]);
  const cfg = settingsV6(ledger), reconciled = row(cfg.reconciled), account = ledger.accounts.find(a => a.id === accountId);
  const selected = staged.filter(line => line.selected || line.match).length;
  const matches = staged.flatMap(line => line.match ? [line.match] : []);
  const repeatedMatch = new Set(matches).size !== matches.length;
  const missingCounterpart = staged.some(({selected, match, entry}) => selected && !match &&
    (entry.type === "transfer" || entry.type === "cardPayment") && (!entry.accountId || !entry.toId));
  const needsPolarity = Boolean(columns && columns.amount >= 0 && columns.direction < 0 && columns.credit < 0 && columns.debit < 0);
  const debitPositive = amountPolarity === "debit";
  useEffect(() => () => {request.current++;passwordRef.current?.cancel();}, []);
  function buildPreview(text: string, mapping: StatementColumns, order: typeof dateOrder, target = accountId) {
    setError("");setNotice("");setPage(0);setStaged([]);setIssues([]);
    try {
      const result = reviewStatement(text, ledger, target, asOf, order, {columns:mapping, debitPositive});
      setStaged(result.entries);setIssues(result.issues);
    } catch (problem) {setError(problem instanceof Error ? problem.message : "Could not map the statement.");}
  }
  async function upload(picked: File) {
    const id = ++request.current;
    setError("");setNotice("");setDetectedNote("");setRowFilter("all");setFile(null);setColumns(null);setStaged([]);setIssues([]);setAmountPolarity("");setWorking(true);
    try {
      const pdf = /\.pdf$/i.test(picked.name);
      if ((!pdf && !/\.(?:csv|tsv)$/i.test(picked.name)) || picked.size > (pdf ? 12_000_000 : 3_000_000))
        throw Error("Choose a CSV or TSV up to 3 MB, or a PDF up to 12 MB.");
      const bytes = await picked.arrayBuffer();
      const pages = pdf ? await readPdf(bytes.slice(0), wrong => new Promise((resolve, reject) => {
        if (request.current !== id) {reject(Error("Upload canceled."));return;}
        const prompt = {name:picked.name, wrong, resolve, cancel: () => reject(Error("Upload canceled."))};
        passwordRef.current = prompt;setPassword(prompt);
      })) : [decodeStatementFile(bytes)];
      if (request.current !== id) return;
      const text = pdf ? statementCsvFromText(pages) : pages[0];
      if (!text) throw Error(pages.some(Boolean) ? "This PDF layout could not be mapped confidently. Try the issuer’s CSV export." :
        "This PDF has no selectable text. Try the issuer’s CSV export or a text-based PDF.");
      const {labels, columns, table} = statementColumns(text);
      if (!labels.length) throw Error("The statement is empty.");
      setFile({name:picked.name,bytes,pages,text,labels});setColumns(columns);
      const order = inferStatementDateOrder(table, columns.date) ?? "day-first";
      setDateOrder(order);
      const detected = detectStatementAccount(picked.name, (pdf ? pages.join("\n") : text), ledger);
      const targetAccountId = accountId || detected?.accountId || "";
      if (!accountId && detected?.accountId) {
        setAccountId(detected.accountId);
        const targetAcc = ledger.accounts.find(a => a.id === detected.accountId);
        if (targetAcc) setDetectedNote("Auto-detected " + targetAcc.name + (detected.reason ? " (" + detected.reason + ")" : "") + ".");
      } else if (accountId && detected?.detectedKind && account && account.type !== detected.detectedKind && account.type !== "cash") {
        setDetectedNote("Note: this file looks like a " + (detected.detectedKind === "credit" ? "credit card" : "bank") + " statement, while " + account.name + " is a " + account.type + " account.");
      }
      if (targetAccountId && columns.date >= 0 && (columns.debit >= 0 || columns.credit >= 0 || columns.amount >= 0 && columns.direction >= 0))
        buildPreview(text, columns, order, targetAccountId);
    } catch (problem) {
      if (request.current === id) setError(problem instanceof Error ? problem.message : "Could not read the statement.");
    } finally {
      if (request.current === id) {setWorking(false);setPassword(null);passwordRef.current = null;}
    }
  }
  function preview() {
    if (!file || !columns || needsPolarity && !amountPolarity) return;
    buildPreview(file.text, columns, dateOrder);
  }
  const smartSuggestions = useMemo(() =>
    staged.map(item => inferStatementRowSuggestion(item, ledger)),
    [staged, ledger]);
  const smartCount = staged.filter((item, idx) => smartSuggestions[idx] && !item.match && item.entry.type !== smartSuggestions[idx]!.type).length;
  const filteredIndices = useMemo(() =>
    staged.map((item, idx) => ({item, idx})).filter(({item}) =>
      rowFilter === "all" ? true :
      rowFilter === "matched" ? Boolean(item.match) :
      rowFilter === "review" ? Boolean(item.possible && !item.match) :
      Boolean(item.selected && !item.match)
    ).map(({idx}) => idx),
    [staged, rowFilter]);
  function applyAllSmart() {
    setStaged(old => old.map((row, idx) => {
      const suggestion = smartSuggestions[idx];
      if (!suggestion || row.match) return row;
      const ready = Boolean(suggestion.accountId && suggestion.toId);
      return {
        ...row,
        possible: ready ? "" : "review",
        selected: ready ? true : row.selected,
        entry: {...row.entry, type: suggestion.type, accountId: suggestion.accountId, toId: suggestion.toId, category: ""}
      };
    }));
  }
  return <div className="stack atlas-statement-workspace"><Panel title="Import a statement" subtitle="Upload a bank or credit card CSV, TSV, or text PDF. Accounts, categories, and repayments map automatically.">
    {!ledger.accounts.length && <p>Add a bank account or credit card in Accounts before importing a statement.</p>}
    <fieldset className="statement-setup" disabled={busy || working || !ledger.accounts.length}>
      <label htmlFor="reconcile-account">Statement account<select id="reconcile-account" name="statementAccount" value={accountId} onChange={e => {
        const target = e.target.value;
        setAccountId(target);setDetectedNote("");setStaged([]);setIssues([]);setError("");setNotice("");
        if (target && file && columns && columns.date >= 0 &&
            (columns.debit >= 0 || columns.credit >= 0 || columns.amount >= 0 && (columns.direction >= 0 || amountPolarity)))
          buildPreview(file.text, columns, dateOrder, target);
      }}>
        <option value="">Auto-detect or choose account</option>{ledger.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <FileIntake label="Upload statement" name="statementFile" accept=".csv,.tsv,.pdf" format="Drop CSV, TSV or text PDF"
        disabled={busy || working || !ledger.accounts.length} onFiles={files => void upload(files[0])} onError={setError} />
    </fieldset>
    {detectedNote && <p className="atlas-preference-notice" role="status">{detectedNote}</p>}
    {working && <p role="status">Processing statement…</p>}
    {file && columns && <div className="atlas-mapping">
      <div><strong>{file.name}</strong><p className="muted">{staged.length ? "Columns detected and mapped. Review matched or flagged rows below." :
        account ? "Check the column mapping to preview transactions." : "Choose the bank account or card for this statement."}</p></div>
      <details open={!staged.length && Boolean(account)}>
        <summary>Column mapping and date format</summary>
        <fieldset className="statement-mapping" disabled={busy || working}>
      <div className="statement-setup">{Object.entries(mappingLabels).map(([key,label]) => {
        const field = key as keyof StatementColumns;
        return <label key={key} htmlFor={"col-" + key}>{label}<select id={"col-" + key} name={key} value={columns[field]} onChange={e => {
          setColumns({...columns,[field]:Number(e.target.value)});setStaged([]);setIssues([]);
        }}><option value={-1}>No column</option>{file.labels.map((heading,index) => <option key={index} value={index}>{heading || "Column " + (index + 1)}</option>)}</select></label>;
      })}
      <label htmlFor="reconcile-date-order">Numeric date format<select id="reconcile-date-order" name="dateOrder" value={dateOrder} onChange={event => {setDateOrder(event.target.value as "day-first" | "month-first");setStaged([]);setIssues([]);}}><option value="day-first">Day / month / year</option><option value="month-first">Month / day / year</option></select></label>
      {needsPolarity && <label htmlFor="reconcile-polarity">Positive amounts mean<select id="reconcile-polarity" name="amountPolarity" value={amountPolarity} onChange={e => {setAmountPolarity(e.target.value as typeof amountPolarity);setStaged([]);setIssues([]);}}><option value="">Choose the statement’s sign convention</option><option value="credit">Money in / card credit</option><option value="debit">Money out / card charge</option></select></label>}
      </div><button type="button" className="primary" disabled={!account || needsPolarity && !amountPolarity} onClick={preview}>Preview transactions</button>
        </fieldset>
      </details>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {issues.length > 0 && <details className="statement-row-issues">
      <summary>{issues.length} {issues.length === 1 ? "row was" : "rows were"} skipped during parsing</summary>
      <p>Correct these rows in the source file or add them manually. They won’t be imported.</p>
      <ul>{issues.slice(0, 20).map(issue => <li key={issue}>{issue}</li>)}</ul>
      {issues.length > 20 && <p>{issues.length - 20} more rows also need attention.</p>}
    </details>}
    {staged.length > 0 && <><div className="statement-review"><strong>{staged.length} rows · {selected} ready to import or match</strong>
      <p className="muted">Review transfers, card repayments and similar transactions before including them. Categories and repayments are pre-suggested when recognized.</p></div>
      <div className="atlas-explore-toolbar">
        <SlidingTabs
          variant="capsule"
          label="Filter staged statement rows"
          value={rowFilter}
          reduced={reduced}
          onChange={next => {setRowFilter(next);setPage(0);}}
          items={[{id: "all", label: "All rows", icon: "layers"}, {id: "ready", label: "Ready", icon: "check"}, {id: "review", label: "Needs review", icon: "bell"}, {id: "matched", label: "Matched", icon: "refresh"}]}
        />
        <div className="button-row">
          {smartCount > 0 && <button type="button" onClick={applyAllSmart}>Apply {smartCount} smart {smartCount === 1 ? "mapping" : "mappings"}</button>}
          <button type="button" onClick={() => setStaged(old => old.map(r => r.match ? r : {...r, selected: true}))}>Select all un-matched</button>
          <button type="button" onClick={() => setStaged(old => old.map(r => ({...r, selected: false})))}>Clear selection</button>
        </div>
      </div>
      <Table headers={["Include", "Date / description", "Type / category", "Amount", "Match recorded entry"]}>{filteredIndices.slice(page * 40, page * 40 + 40).map(i => {
      const item = staged[i];
      const suggestion = suggestedCollection(item.entry, collections);
      const rowSuggestion = smartSuggestions[i];
      const classify = (key: "person" | "collection", value: string) => setStaged(old => old.map((row, j) =>
        i === j ? {...row, entry: {...row.entry, [key]: value}} : row));
      return <tr key={item.entry.id}><td><input type="checkbox" aria-label={"Include row " + (i + 1)} checked={item.selected || Boolean(item.match)} disabled={Boolean(item.match) || busy || working} onChange={e => setStaged(old => old.map((r, j) => i === j ? {...r, selected: e.target.checked} : r))} /></td>
        <td>{item.entry.date}<small>{item.entry.note}</small>
          {rowSuggestion && !item.match && item.entry.type !== rowSuggestion.type && (
            <button type="button" className="atlas-suggestion-pill" disabled={working || busy}
              onClick={() => setStaged(old => old.map((r, j) => i === j ? {
                ...r,
                possible: rowSuggestion.accountId && rowSuggestion.toId ? "" : "review",
                selected: Boolean(rowSuggestion.accountId && rowSuggestion.toId),
                entry: {...r.entry, type: rowSuggestion.type, accountId: rowSuggestion.accountId, toId: rowSuggestion.toId, category: ""}
              } : r))}>{rowSuggestion.label}</button>
          )}
          {!item.match && <details><summary>{item.entry.person || item.entry.collection ? [item.entry.person, item.entry.collection && "#" + item.entry.collection].filter(Boolean).join(" · ") : "Person or collection"}</summary>
            <label>Person<input aria-label={"Row " + (i + 1) + " person"} maxLength={80} defaultValue={item.entry.person}
              disabled={working || busy} onBlur={e => classify("person", e.currentTarget.value.trim())} /></label>
            <label>Collection<input key={item.entry.collection ?? ""} aria-label={"Row " + (i + 1) + " collection"} maxLength={60} defaultValue={item.entry.collection}
              disabled={working || busy} onBlur={e => classify("collection", collectionTag(e.currentTarget.value))} /></label>
          </details>}
          {!item.match && !item.entry.collection && suggestion && <button type="button" disabled={working || busy}
            onClick={() => classify("collection", suggestion)}>Add to #{suggestion}</button>}
        </td><td><select aria-label={"Row " + (i + 1) + " type"} value={item.entry.type} disabled={Boolean(item.match)}
          onChange={e => setStaged(old => old.map((r, j) => {
            if (i !== j) return r;
            const type = e.target.value as Entry["type"], incoming = r.signed > 0;
            const linked = type === "transfer" || type === "cardPayment";
            const source = incoming && linked ? "" : accountId;
            const toId = incoming && linked ? accountId : "";
            const category = type === "cardPayment" || type === "transfer" ? "" : type === "income" ? ledger.categories.income[0] : ledger.categories.expense[0];
            return {...r, entry: {...r.entry, type, accountId: source, toId, category}};
          }))}>{(account?.type === "credit" ? item.signed > 0 ? ["refund", "cardPayment"] as const : ["expense"] as const
            : item.signed > 0 ? ["income", "refund", "transfer"] as const : ["expense", "transfer", "cardPayment"] as const)
            .map(t => <option key={t} value={t}>{transactionLabels[t]}</option>)}</select>
          {(item.entry.type === "transfer" || item.entry.type === "cardPayment") ? <>
            <label>From<select value={item.entry.accountId} disabled={Boolean(item.match) || item.signed < 0} onChange={e => setStaged(old => old.map((r, j) => i === j ? {...r, entry: {...r.entry, accountId: e.target.value}} : r))}>
              <option value="">Choose funding account</option>{ledger.accounts.filter(a => a.type !== "credit" && a.id !== item.entry.toId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <label>To<select value={item.entry.toId} disabled={Boolean(item.match) || item.signed > 0} onChange={e => setStaged(old => old.map((r, j) => i === j ? {...r, entry: {...r.entry, toId: e.target.value}} : r))}>
              <option value="">Choose receiving account</option>{ledger.accounts.filter(a => a.id !== item.entry.accountId && (item.entry.type === "cardPayment" ? a.type === "credit" : a.type !== "credit")).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          </> : <select aria-label={"Row " + (i + 1) + " category"} value={item.entry.category} disabled={Boolean(item.match)}
          onChange={e => setStaged(old => old.map((r, j) => i === j ? {...r, entry: {...r.entry, category: e.target.value}} : r))}>
          {(item.entry.type === "income" ? ledger.categories.income : ledger.categories.expense).map(c => <option key={c}>{c}</option>)}</select>}</td><td>{money(minor(item.entry.amount))}</td>
        <td><select aria-label={"Row " + (i + 1) + " match"} value={item.match} onChange={e => setStaged(old => old.map((r, j) => i === j ? {...r, match: e.target.value, selected: false} : r))}>
          <option value="">Create new entry if included</option>{statementMatches(ledger, item).map(t =>
            <option value={t.id} key={t.id}>{t.note || t.type} · {transactionLabels[t.type]} · {t.date}</option>)}</select>{item.possible && !item.match && <small>Review before including this row.</small>}</td></tr>;
      })}</Table>
      {filteredIndices.length > 40 && <div className="button-row"><button disabled={!page} onClick={() => setPage(page - 1)}>Previous rows</button>
        <span>Page {page + 1} of {Math.ceil(filteredIndices.length / 40)}</span><button disabled={(page + 1) * 40 >= filteredIndices.length} onClick={() => setPage(page + 1)}>Next rows</button></div>}
      {missingCounterpart && <p role="status">Choose the other account for each transfer or card repayment you include.</p>}
      {repeatedMatch && <p role="status">Two rows match the same recorded entry. Change one of the matches before importing.</p>}
      <button className="primary" disabled={busy || working || !file || !selected || missingCounterpart || repeatedMatch} onClick={async () => {
        if (!file || !columns || saving.current) return;
        saving.current = true;
        setWorking(true);setError("");
        try {
          const id = await documentDigest(file.bytes);
          const originals = await deviceRecord<{id:string; accountId?:string; outcomes?:Record<string,string>}[]>(scope,"document-index",vaultKey) ?? [];
          const previous = originals.find(item => item.id === id);
          if (previous?.accountId && previous.accountId !== accountId)
            throw Error("This statement is already assigned to " + accountName(ledger, previous.accountId) + ".");
          await deviceRecord(scope,"original-" + id,vaultKey,base64(new Uint8Array(file.bytes)));
          const batch = {id,name:file.name,kind:"Statement" as const,pages:file.pages,date:asOf,accountId,staged,statementMapping:{columns,dateOrder,debitPositive}};
          if (!previous) await saveDocumentIndex(scope,vaultKey,batch);
          if (await save(s => importStatement(s,staged.map(line => ({...line,entry:{...line.entry,importDocumentId:id,importRowKey:rowKey(line)}})),file.name,"",asOf,false),true)) {
            setStaged([]);setFile(null);setColumns(null);setIssues([]);
            setNotice(selected + (selected === 1 ? " row" : " rows") + " imported or matched. The encrypted original is in Documents.");
            const outcomes = Object.fromEntries(staged.filter(line => line.selected || line.match).map(line => [rowKey(line),line.match || line.entry.id]));
            await saveDocumentIndex(scope,vaultKey,{...batch,staged:staged.filter(line => !outcomes[rowKey(line)]),outcomes:{...previous?.outcomes,...outcomes}});
          }
        } catch (problem) {setError(problem instanceof Error ? problem.message : "Could not save the local statement.");}
        finally {saving.current = false;setWorking(false);}
      }}>Import reviewed statement</button></>}
    </Panel>
    {password && <PdfUnlock key={String(password.wrong)} filename={password.name} wrong={password.wrong}
      onUnlock={value => {passwordRef.current = null;setPassword(null);password.resolve(value);}}
      onSkip={() => {passwordRef.current = null;setPassword(null);password.cancel();}} />}
    {account && <details className="atlas-secondary-task"><summary>Confirm current balance</summary>
      <p className="muted">{account.name + " · recorded " + money(balance(ledger, account, asOf))}</p>
      <form className="filter-row" key={accountId} onSubmit={e => {e.preventDefault();const data = new FormData(e.currentTarget);void save(s => reconcileBalance(s, accountId, amount(data, "balance"), value(data, "date"), asOf));}}>
        <Input name="balance" label="Bank / card confirmed balance ₹" /><Input name="date" label="Balance date" type="date" initial={asOf} max={asOf} /><button disabled={busy}>Confirm balance</button></form>
    </details>}
    <details className="atlas-secondary-task"><summary>Legacy statement archive</summary><Table headers={["File", "Account", "Imported", ""]}>{rows(ledger.settings.statementArchives).map(item =>
      <tr key={field(item, "id")}><td>{field(item, "name")}</td><td>{accountName(ledger, item.accountId)}</td><td>{field(item, "importedAt")}</td><td><button onClick={() => download(field(item, "name"), new Blob([field(item, "text")], {type: "text/csv"}))}>Download original</button></td></tr>)}</Table>
      <p className="muted">{Object.keys(reconciled).length} entries reconciled. New originals are stored in Documents. Previously archived CSVs are included in ledger backups.</p>
    </details>
  </div>;
}

export function RewardsView(props: FeatureProps) {
  const {ledger, asOf, save} = props;
  const [editing, setEditing] = useState(false), [post, setPost] = useState<Row | null>(null);
  const rewards = rows(settingsV6(ledger).cashback);
  return <div className="stack"><Stats items={[["Pending cashback", sum(rewards.filter(r => !r.postedId).map(r => minor(r.amount)))],
    ["Credited cashback", sum(rewards.filter(r => r.postedId && !hasReversal(ledger, field(r, "postedId"), asOf)).map(r => minor(r.amount)))]]} />
    <Panel title="Cashback tracker" action={<button className="primary" aria-label="+ Track cashback" onClick={() => setEditing(true)}><Icon name="plus" /><span>Track cashback</span></button>}>
      <Table headers={["Purchase", "Expected reward", "Status", ""]}>{rewards.map(reward => <tr key={field(reward, "id")}><td>{ledger.transactions.find(t => t.id === reward.txId)?.note || "Purchase"}</td>
        <td>{money(minor(reward.amount))}</td><td>{reward.postedId ? hasReversal(ledger, field(reward, "postedId"), asOf) ? "Credit reversed" : "Credited" : "Pending"}</td>
        <td>{!reward.postedId && <button onClick={() => setPost(reward)}>Record credit</button>}</td></tr>)}</Table>
    </Panel>
    {editing && <Editor title="Track cashback" {...props} close={() => setEditing(false)} onSave={data => save(s => {
      const entry = s.transactions.find(t => t.id === value(data, "transaction")), reward = amount(data, "amount");
      if (!entry || entry.type !== "expense" || reward <= 0 || reward > entry.amount) throw new Error("Choose an expense and a positive reward no larger than the purchase.");
      return {...s, settings: {...s.settings, dailyV6: {...settingsV6(s), cashback: [...rows(settingsV6(s).cashback),
        {id: crypto.randomUUID(), txId: entry.id, amount: reward, postedId: "", note: value(data, "note")}]}}};
    })}><Select name="transaction" label="Original purchase" options={ledger.transactions.filter(t => t.type === "expense").toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 500).map(t => ({id: t.id, name: t.date + " · " + (t.note || t.category)}))} />
      <Input name="amount" label="Expected reward ₹" /><Input name="note" label="Notes" required={false} maxLength={200} /></Editor>}
    {post && <Editor title="Record cashback credit" {...props} close={() => setPost(null)} onSave={data => save(s => {
      const reward = rows(settingsV6(s).cashback).find(r => r.id === post.id), original = s.transactions.find(t => t.id === reward?.txId);
      if (!reward || reward.postedId || !original) throw new Error("This reward is already recorded or its purchase is missing.");
      const entry: Entry = {id: crypto.randomUUID(), type: "refund", date: value(data, "date"), amount: Number(reward.amount),
        accountId: original.accountId, category: original.category, note: "Cashback · " + original.note};
      const next = addEntry(s, entry, asOf);
      return {...next, settings: {...next.settings, dailyV6: {...settingsV6(next), cashback: rows(settingsV6(next).cashback).map(r => r.id === reward.id ? {...r, postedId: entry.id} : r)}}};
    })}><p className="editor-note">{money(minor(post.amount))} will be credited to the original payment account.</p>
      <Input name="date" label="Credited on" type="date" initial={asOf} max={asOf} /></Editor>}
  </div>;
}

export function ReceiptsView({ledger, save, busy}: FeatureProps) {
  const [transaction, setTransaction] = useState(ledger.transactions[0]?.id ?? ""), [error, setError] = useState("");
  return <div className="stack"><Panel title="Receipts & attachments" subtitle="Files are encrypted with your ledger and included in its backups"
    action={<button onClick={() => download("Finance_Atlas_Full_Archive.zip", receiptArchive(ledger))}><Icon name="download" /><span>Export unencrypted receipts ZIP</span></button>}>
    <div className="filter-row"><label>Transaction<select value={transaction} onChange={e => setTransaction(e.target.value)}><option value="">Choose an entry</option>
      {ledger.transactions.toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 1000).map(t => <option key={t.id} value={t.id}>{t.date} · {t.note || t.type}</option>)}</select></label>
      <label>Attach image / PDF<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={busy || !transaction}
        onChange={async e => {const file = e.target.files?.[0];e.target.value = "";if (!file) return;setError("");
          try {const next = await attachReceipt(ledger, transaction, file), receipt = rows(next.receipts).at(-1)!;await save(s => {
            if (!s.transactions.some(t => t.id === transaction)) throw new Error("The transaction is no longer available.");
            return {...s, receipts: [...rows(s.receipts), receipt]};
          });} catch (problem) {setError(problem instanceof Error ? problem.message : "Could not attach file.");}
        }} /></label></div>{error && <p className="error">{error}</p>}
    <Table headers={["File", "Transaction", "Size", ""]}>{rows(ledger.receipts).map(receipt => <tr key={field(receipt, "id")}><td>{field(receipt, "name")}</td>
      <td>{ledger.transactions.find(t => t.id === receipt.txId)?.note || "Imported attachment"}</td><td>{Math.round(Number(receipt.size) / 1024)} KB</td>
      <td><div className="button-row"><button onClick={() => download(field(receipt, "name"), new Blob([unbase64(field(receipt, "data"))], {type: field(receipt, "type")}))}><Icon name="download" /><span>Download file</span></button>
        <button disabled={busy} onClick={() => save(s => ({...s, receipts: rows(s.receipts).filter(r => r.id !== receipt.id)}), true)}><Icon name="trash" /><span>Remove attachment</span></button></div></td></tr>)}</Table>
    </Panel></div>;
}

export function SettingsExtras(props: FeatureProps & {
  section: SettingsGroup; envelope: Envelope; vaultKey: CryptoKey; backups: BackupControls;
  cloudEmail?: string | null; rekeyPassphrase?: (current: string, next: string) => Promise<void>;
  previewRestore: (ledger: Ledger) => void;
}) {
  const {ledger, asOf, month, save, busy, backups, envelope, vaultKey, cloudEmail, rekeyPassphrase, previewRestore, section} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const cfg = settingsV6(ledger);
  const ui = row(ledger.settings.uiCustomization), savedOrder = Array.isArray(ui.tabOrder) ? ui.tabOrder as string[] : [];
  const order = [...savedOrder.filter(id => Object.values(viewIds).includes(id)), ...Object.values(viewIds).filter(id => !savedOrder.includes(id))];
  const [category, setCategory] = useState(false), [template, setTemplate] = useState(false), [encrypted, setEncrypted] = useState(""), [recovery, setRecovery] = useState<{day: string; envelope: Envelope}[] | null>(null);
  const [notificationMessage, setNotificationMessage] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [deviceBackup, setDeviceBackup] = useState<File | null>(null);
  const [pastDevice, setPastDevice] = useState<Envelope | null>(null);
  const [deviceMessage, setDeviceMessage] = useState("");
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [libraryStatus, setLibraryStatus] = useState<"checking" | "empty" | "available" | "unknown">("checking");
  const [ledgerPrepared, setLedgerPrepared] = useState(false);
  const [ledgerBackupError, setLedgerBackupError] = useState("");
  const [libraryPrepared, setLibraryPrepared] = useState(false);
  const [ledgerAcknowledged, setLedgerAcknowledged] = useState(false);
  const [libraryAcknowledged, setLibraryAcknowledged] = useState(false);
  const [ledgerRestore, setLedgerRestore] = useState("Not confirmed in this session. If a previous restore was interrupted, inspect the workspace before trying again.");
  const [libraryRestore, setLibraryRestore] = useState("Not confirmed in this session. If a previous restore was interrupted, inspect the device library before trying again.");
  const [passkeySlot, setPasskeySlot] = useState<PasskeySlot | null>(null);
  const [recoveryCreatedAt, setRecoveryCreatedAt] = useState<string | null>(null);
  const [securityModal, setSecurityModal] = useState<"passkey" | "recovery" | "rekey" | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityError, setSecurityError] = useState("");
  const [securityNotice, setSecurityNotice] = useState("");
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState("");
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [rekeyDraft, setRekeyDraft] = useState("");
  const deviceOperation = useRef<AbortController | null>(null);
  useEffect(() => () => {deviceOperation.current?.abort();}, [section, vaultKey]);
  useEffect(() => {
    let active = true, request = 0;
    setLibraryStatus("checking");setLedgerPrepared(false);setLedgerBackupError("");setLibraryPrepared(false);
    setLedgerAcknowledged(false);setLibraryAcknowledged(false);
    const refresh = () => {
      if (section !== "Data, backup & security") return;
      const current = ++request;
      setLibraryPrepared(false);setLibraryAcknowledged(false);
      setLibraryStatus("checking");
      void hasDeviceRecords(envelope.salt)
        .then(present => {if (active && current === request) setLibraryStatus(present ? "available" : "empty");})
        .catch(() => {if (active && current === request) setLibraryStatus("unknown");});
    };
    const restored = () => setLedgerRestore("Ledger restored. Review the ledger and restore the device library separately if needed.");
    refresh();
    window.addEventListener("atlas-documents-changed", refresh);
    window.addEventListener("atlas-device-records-changed", refresh);
    window.addEventListener("atlas-device-library-restored", refresh);
    window.addEventListener("atlas-ledger-backup-restored", restored);
    return () => {active = false;window.removeEventListener("atlas-documents-changed", refresh);window.removeEventListener("atlas-device-records-changed", refresh);window.removeEventListener("atlas-device-library-restored", refresh);window.removeEventListener("atlas-ledger-backup-restored", restored);};
  }, [section, vaultKey, envelope.salt]);
  useEffect(() => {
    if (section !== "Data, backup & security") return;
    const scope = base64(envelope.salt);
    let active = true;
    void Promise.all([getEnrolledPasskey(scope), hasRecoverySlot(scope)]).then(([pk, rec]) => {
      if (!active) return;
      setPasskeySlot(pk ?? null);
      setRecoveryCreatedAt(rec ?? null);
    }).catch(() => {});
    return () => {active = false;};
  }, [section, envelope.salt, envelope.revision]);
  useEffect(() => {setLedgerPrepared(false);setLedgerBackupError("");setLedgerAcknowledged(false);}, [envelope.revision]);
  useEffect(() => {setLedgerRestore("Not confirmed in this session. If a previous restore was interrupted, inspect the workspace before trying again.");setLibraryRestore("Not confirmed in this session. If a previous restore was interrupted, inspect the device library before trying again.");}, [section, vaultKey]);

  async function useDeviceBackup(action: (signal: AbortSignal) => Promise<string>) {
    if (deviceOperation.current) return false;
    const operation = new AbortController();
    deviceOperation.current = operation;
    setDeviceMessage("");setDeviceBusy(true);
    try {
      const message = await action(operation.signal);
      operation.signal.throwIfAborted();
      setDeviceMessage(message);
      return true;
    } catch (error) {
      if (!operation.signal.aborted) setDeviceMessage(error instanceof Error ? error.message : "The device backup could not be processed.");
      return false;
    } finally {deviceOperation.current = null;setDeviceBusy(false);}
  }

  async function downloadDevice(source: Envelope, key: CryptoKey, signal: AbortSignal) {
    const archive = await exportDeviceRecords(source.salt, key);
    signal.throwIfAborted();
    download("Finance_Atlas_Device_" + asOf + ".atlasdevice", archive);
    return "Encrypted device backup prepared.";
  }
  return <>
    {section === "Data, backup & security" && <><Panel title="Workspace lock & session security">
      <div className="atlas-settings-telemetry">
        <div><span>Auto-lock timer</span><strong>{Number(cfg.idleLockMinutes) ? `${cfg.idleLockMinutes} min` : "Off"}</strong></div>
        <div><span>Tab refresh</span><StatusBadge tone={cfg.keepTabSession !== false ? "info" : "success"} dot>{cfg.keepTabSession !== false ? "Keep unlocked" : "Strict RAM-only"}</StatusBadge></div>
        <div><span>Passkey unlock</span><StatusBadge tone={passkeySlot ? "success" : "neutral"} dot>{passkeySlot ? "Enrolled" : "Not set"}</StatusBadge></div>
        <div><span>Recovery kit</span><StatusBadge tone={recoveryCreatedAt ? "success" : "neutral"} dot>{recoveryCreatedAt ? "Ready" : "Not set"}</StatusBadge></div>
      </div>
      <form className="filter-row" onSubmit={event => {
        event.preventDefault();
        const minutes = Number(new FormData(event.currentTarget).get("idleMinutes"));
        void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),idleLockMinutes:minutes}}}));
      }}>
        <Select name="idleMinutes" label="Lock after inactivity" initial={String(cfg.idleLockMinutes || 0)}
          options={[{id:"0",name:"Off"},{id:"5",name:"5 minutes"},{id:"15",name:"15 minutes"},{id:"30",name:"30 minutes"},{id:"60",name:"60 minutes"}]} />
        <button disabled={busy}><Icon name="check" /><span>Save vault preferences</span></button>
      </form>
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.keepTabSession !== false} disabled={busy}
        onCheckedChange={({checked}) => {
          if (!checked) void forgetSession().catch(() => {});
          void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),keepTabSession:checked}}}));
        }}>
        <Switch.HiddenInput />
        <Switch.Label><span className="atlas-switch-title"><Icon name="lock" /><span>Keep unlocked across tab refreshes</span></span>
          <small className="muted">When off, the vault key stays strictly non-extractable in RAM and locks on every refresh.</small></Switch.Label>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.lockOnHide === true} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),lockOnHide:checked}}}))}>
        <Switch.HiddenInput />
        <Switch.Label><span className="atlas-switch-title"><Icon name="eyeOff" /><span>Lock immediately when tab hides or device sleeps</span></span>
          <small className="muted">Locking in one browser tab automatically locks all open Finance Atlas tabs.</small></Switch.Label>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
      <p className="muted">Unlock with your passkey or vault passphrase after locking. Unsaved form edits are discarded when the vault locks.</p>
    </Panel><Panel title="Passkey, recovery key & passphrase" subtitle="Manage zero-knowledge credentials stored strictly on this device.">
      {securityNotice && <p className="notice" role="status">{securityNotice}</p>}
      {generatedRecoveryKey && <div className="atlas-recovery-box" role="region" aria-label="Recovery key kit">
        <strong>Save your one-time recovery key</strong>
        <p className="muted">Store this somewhere safe outside this browser. It will not be shown again once dismissed.</p>
        <code className="atlas-recovery-code">{generatedRecoveryKey}</code>
        <div className="button-row">
          <button type="button" onClick={() => {
            if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(generatedRecoveryKey).then(() => {
                setCopiedRecovery(true);window.setTimeout(() => setCopiedRecovery(false), 2000);
              }).catch(() => {});
            }
          }}><Icon name={copiedRecovery ? "check" : "copy"} /><span>{copiedRecovery ? "Copied" : "Copy key"}</span></button>
          <button type="button" onClick={() => download("Finance_Atlas_Recovery_Key_" + asOf + ".txt",
            "Finance Atlas Recovery Key\nCreated: " + new Date().toISOString() + "\nKey: " + generatedRecoveryKey + "\n\nKeep this file offline and private.\n")}>
            <Icon name="download" /><span>Download .txt kit</span></button>
          <button type="button" onClick={() => setGeneratedRecoveryKey("")}>Done</button>
        </div>
      </div>}
      <div className="atlas-security-grid">
        <div className="atlas-security-item">
          <div>
            <strong><Icon name="fingerprint" /> Biometric Passkey</strong>
            <p className="muted">{!passkeySupported() ? "WebAuthn passkeys require HTTPS or localhost." : passkeySlot ? `Enrolled (${new Date(passkeySlot.createdAt).toLocaleDateString("en-IN")}) · Touch ID / Face ID / Windows Hello.` : "Add a hardware-backed passkey for fast unlock after signing in."}</p>
          </div>
          <div className="button-row">
            {passkeySupported() && <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("passkey");}}>
              <Icon name="fingerprint" /><span>{passkeySlot ? "Replace passkey" : "Enroll passkey"}</span>
            </button>}
            {passkeySlot && <button type="button" disabled={busy || securityBusy} onClick={() => void removePasskey(base64(envelope.salt)).then(() => {setPasskeySlot(null);setSecurityNotice("Passkey removed from this device.");})}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>
        <div className="atlas-security-item">
          <div>
            <strong><Icon name="key" /> Recovery Key Kit</strong>
            <p className="muted">{recoveryCreatedAt ? `Active (${new Date(recoveryCreatedAt).toLocaleDateString("en-IN")}) · Unlocks vault if you forget your passphrase.` : "Generate an offline recovery code so strong passphrases never risk permanent lockout."}</p>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("recovery");}}>
              <Icon name="key" /><span>{recoveryCreatedAt ? "Rotate recovery key" : "Create recovery key"}</span>
            </button>
            {recoveryCreatedAt && <button type="button" disabled={busy || securityBusy} onClick={() => void removeRecoverySlot(base64(envelope.salt)).then(() => {setRecoveryCreatedAt(null);setGeneratedRecoveryKey("");setSecurityNotice("Recovery key removed from this device.");})}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>
        {rekeyPassphrase && <div className="atlas-security-item">
          <div>
            <strong><Icon name="shield" /> Vault Passphrase</strong>
            <p className="muted">Rotate your passphrase with a fresh 16-byte salt and re-encrypt your ledger and device library atomically.</p>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setRekeyDraft("");setSecurityModal("rekey");}}>
              <Icon name="edit" /><span>Change passphrase</span>
            </button>
          </div>
        </div>}
      </div>
    </Panel><Panel title="Encrypted backups & restore" subtitle="Ledger + receipts (.atlasenc) and documents + Assistant history (.atlasdevice) are sealed separately.">
      <div className="atlas-security-grid">
        <div className="atlas-security-item">
          <div>
            <strong><Icon name="shield" /> 1. Ledger &amp; receipts</strong>
            <p className="muted" role="status">{ledgerBackupError || (ledgerPrepared ? "Download prepared. Check that your browser saved the file." : "Transactions, budgets, goals, and attached receipts.")}</p>
            <p className="muted" role="status">{ledgerRestore}</p>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy} onClick={() => {setLedgerPrepared(false);setLedgerAcknowledged(false);setLedgerBackupError("");try {download("Finance_Atlas_" + asOf + ".atlasenc", serializeEnvelope(envelope));setLedgerPrepared(true);} catch {setLedgerBackupError("The ledger backup could not be prepared. Try again.");}}}>
              <Icon name="download" /><span>Prepare ledger backup</span>
            </button>
            {ledgerPrepared && <label className="checkbox"><input type="checkbox" checked={ledgerAcknowledged} onChange={e => setLedgerAcknowledged(e.currentTarget.checked)} />I have saved the ledger file</label>}
            <button type="button" onClick={async () => setRecovery(await snapshots())}><Icon name="clock" /><span>Browse local recovery snapshots</span></button>
          </div>
          <label className="atlas-file-label-box"><span>Restore encrypted backup (.atlasenc)</span>
            <input type="file" accept=".atlasenc,application/json" onChange={async e => {const file = e.target.files?.[0];e.target.value = "";if (!file) return;if (file.size > 42_000_000) {setLedgerRestore("Choose an encrypted ledger backup no larger than 42 MB.");return;}try {setEncrypted(await file.text());} catch {setLedgerRestore("The selected backup could not be read. Choose it again.");}}} />
          </label>
        </div>

        <div className="atlas-security-item">
          <div>
            <strong><Icon name="file" /> 2. Documents &amp; Assistant history</strong>
            <p className="muted" role="status">{deviceBusy ? "Preparing device library…" : libraryPrepared ? "Download prepared. Check that your browser saved the file." : libraryStatus === "checking" ? "Checking this vault’s device library…" : libraryStatus === "empty" ? "No device library records were found for this vault on this device." : libraryStatus === "unknown" ? "Could not check this device library. Try the individual export below." : "Encrypted originals, extracted statements, and chat logs on this device."}</p>
            <p className="muted">Cloud ledger sync does not include the device library.</p>
            <p className="muted" role="status">{libraryRestore}</p>
            {deviceMessage && <p role="status">{deviceMessage}</p>}
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || deviceBusy || libraryStatus === "checking" || libraryStatus === "empty"} onClick={() => {setLibraryPrepared(false);setLibraryAcknowledged(false);void useDeviceBackup(async signal => {const message = await downloadDevice(envelope, vaultKey, signal);setLibraryPrepared(true);return message;});}}>
              <Icon name="download" /><span>Prepare device library backup</span>
            </button>
            {libraryPrepared && <label className="checkbox"><input type="checkbox" checked={libraryAcknowledged} onChange={e => setLibraryAcknowledged(e.currentTarget.checked)} />I have saved the device library file</label>}
            <button type="button" disabled={busy || deviceBusy} onClick={() => void useDeviceBackup(signal => downloadDevice(envelope, vaultKey, signal))}>
              <Icon name="download" /><span>Download device backup</span>
            </button>
          </div>
          <label className="atlas-file-label-box"><span>Restore into an empty device library</span>
            <input type="file" name="deviceBackup" accept=".atlasdevice,application/json" disabled={busy || deviceBusy}
              onChange={event => {
                const file = event.currentTarget.files?.[0];event.currentTarget.value = "";
                if (file && file.size <= deviceBackupLimit) {setDeviceMessage("");setDeviceBackup(file);}
                else if (file) setDeviceMessage("Choose a device backup no larger than 42 MB.");
              }} />
          </label>
        </div>

        <div className="atlas-security-item">
          <div>
            <strong><Icon name="refresh" /> Automatic device &amp; folder backups</strong>
            <p className="muted" role="status">{backups.localStatus} · {backups.message}</p>
            {backups.folder && <p className="muted">Selected folder · {backups.folder}</p>}
            {backups.lastAt && <small className="muted">Last verified {new Date(backups.lastAt).toLocaleString("en-IN")}</small>}
          </div>
          <div className="button-row">
            <button type="button" onClick={() => void backups.choose()}><Icon name="file" /><span>Choose backup folder</span></button>
            <button type="button" disabled={!backups.folder} onClick={() => void backups.toggle()}><Icon name={backups.enabled ? "eyeOff" : "refresh"} /><span>{backups.enabled ? "Pause" : "Enable"} daily backups</span></button>
            <button type="button" disabled={!backups.enabled} onClick={() => void backups.run()}><Icon name="check" /><span>Back up now</span></button>
            <button type="button" onClick={() => download("Finance_Atlas_" + asOf + ".atlasenc", serializeEnvelope(envelope))}><Icon name="download" /><span>Download encrypted backup</span></button>
          </div>
        </div>
      </div>
    </Panel></>}
    {section === "Appearance & navigation" && <Panel title="Display preferences">
      <div className="appearance-controls"><div><strong><Icon name="sun" /> Workspace theme</strong><small className="muted">Adapts color contrast and surface depth cleanly.</small></div>
        <SlidingTabs
          variant="neutral"
          label="Workspace theme"
          value={(field(row(ledger.settings.appearance), "theme") || "light") === "dark" ? "dark" : "light"}
          reduced={reduced}
          onChange={theme => {if (!busy) void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), theme}}}));}}
          items={[
            {id: "light", label: "Light", icon: "sun", ariaLabel: "Use light theme"},
            {id: "dark", label: "Dark", icon: "moon", ariaLabel: "Use dark theme"}
          ]}
        /></div>
      <Switch.Root unstyled className="atlas-setting-switch" checked={row(ledger.settings.appearance).reduceMotion === true} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), reduceMotion: checked}}}))}>
        <Switch.HiddenInput aria-describedby="motion-description" />
        <div><Switch.Label><span className="atlas-switch-title"><Icon name="sliders" /><span>Reduce animations</span></span></Switch.Label><small className="muted" id="motion-description">Limits interface motion in Finance Atlas. Your device’s reduced-motion preference always applies.</small></div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
    </Panel>}
    {section === "Reporting & budgets" && <Panel title="Reporting period and balances">
      <div className="atlas-settings-telemetry">
        <div><span>Calendar mode</span><strong>{field(row(ledger.settings.reportingPeriod), "mode") === "salary" ? "Salary cycle" : "Calendar month"}</strong></div>
        <div><span>Cycle start day</span><strong>Day {Number(row(ledger.settings.reportingPeriod).day) || Number(row(ledger.settings.salary).day) || 1}</strong></div>
        <div><span>Cash buffer</span><strong>{money(minor(Number(cfg.reservedCash) || 0))}</strong></div>
        <div><span>Rollover window</span><StatusBadge tone={cfg.rollover ? "success" : "neutral"} dot>{cfg.rollover ? `${Number(cfg.rolloverMonths) || 12} mo active` : "Off"}</StatusBadge></div>
      </div>
      <form key={JSON.stringify([ledger.settings.reportingPeriod, cfg])} onSubmit={event => {event.preventDefault();const data = new FormData(event.currentTarget);void save(s => ({
        ...s, settings: {...s.settings, reportingPeriod: {mode: value(data, "mode"), day: Number(value(data, "day"))},
          dailyV6: {...settingsV6(s), reservedCash: amount(data, "reserved"), otherAssets: amount(data, "assets"), rollover: data.has("rollover"), rolloverMonths: Number(value(data, "rolloverMonths"))}}}));}}>
        <fieldset disabled={busy}><div className="filter-row"><Select name="mode" label="Reporting calendar" initial={field(row(ledger.settings.reportingPeriod), "mode") || "calendar"}
          options={[{id: "calendar", name: "Calendar month"}, {id: "salary", name: "Salary cycle"}]} />
          <Input name="day" label="Salary / period start day" type="number" min={1} max={31} initial={Number(row(ledger.settings.reportingPeriod).day) || Number(row(ledger.settings.salary).day) || 1} />
          <Input name="reserved" label="Cash buffer ₹" initial={Number(cfg.reservedCash) || 0} />
          <Input name="assets" label="Additional owned assets ₹" initial={Number(cfg.otherAssets) || 0} />
          <Input name="rolloverMonths" label="Rollover lookback months" type="number" min={1} max={60} initial={Number(cfg.rolloverMonths) || 12} /></div>
          <Check name="rollover" label="Carry unused budget between periods" initial={cfg.rollover === true} />
          <button className="primary"><Icon name="check" /><span>Save preferences</span></button></fieldset></form>
    </Panel>}
    {section === "Reminders" && <Panel title="Notification preferences">
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.reminders !== false} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), reminders: checked}}}))}>
        <Switch.HiddenInput /><div><Switch.Label><span className="atlas-switch-title"><Icon name="bell" /><span>In-app due reminders</span></span></Switch.Label><small className="muted">Show upcoming payments in Atlas Brief.</small></div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
      <div className="button-row section-gap"><button disabled={busy} onClick={async () => {
        try {
          if (typeof Notification === "undefined") throw new Error("This browser supports in-app reminders. System notifications are unavailable here.");
          const permission = await Notification.requestPermission();
          if (permission !== "granted") {setNotificationMessage("Permission was not granted. In-app reminders remain available.");return;}
          await save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), notifications: true}}}));
          setNotificationMessage("System reminders are enabled while the workspace is open and unlocked.");
        } catch (error) {setNotificationMessage(error instanceof Error ? error.message : "Notifications could not be enabled.");}
      }}><Icon name="bell" /><span>Enable system reminders</span></button>
        <button disabled={busy || !cfg.notifications} onClick={() => save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), notifications: false}}}))}><Icon name="eyeOff" /><span>Pause system reminders</span></button></div>
      {notificationMessage && <p className="muted">{notificationMessage}</p>}
    </Panel>}
    {section === "Transaction tools" && <><Panel title="Categories & quick entry" subtitle="Organize spending groups and 1-click entry templates." action={<div className="button-row"><button onClick={() => setCategory(true)}><Icon name="plus" /><span>Add / merge category</span></button><button onClick={() => setTemplate(true)}><Icon name="plus" /><span>Add template</span></button></div>}>
      <div className="atlas-cat-pills" aria-label="Expense categories">{ledger.categories.expense.map(c => <span className="atlas-cat-pill" key={c}>{c}</span>)}</div>
      <Table headers={["Quick entry template", "Category", "Amount", ""]}>{rows(cfg.merchantTemplates).map(item =>
        <tr key={field(item, "id")}><td>{field(item, "name")}</td><td>{field(item, "category")}</td><td className="number">{money(minor(Number(item.amount) || 0))}</td>
          <td><button disabled={busy} onClick={() => save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s),
            merchantTemplates: rows(settingsV6(s).merchantTemplates).filter(t => t.id !== item.id)}}}))}><Icon name="trash" /><span>Remove template</span></button></td></tr>)}</Table>
    </Panel><Panel title="Recorded bills" subtitle="Match existing transactions to recurring bills in your ledger.">
      <button disabled={busy} onClick={() => save(s => matchRecordedBills(s, asOf))}><Icon name="check" /><span>Match recorded bills</span></button>
    </Panel></>}
    {section === "Appearance & navigation" && <Panel title="Navigation & dashboard">
      <form key={JSON.stringify(ui)} onSubmit={event => {event.preventDefault();const data = new FormData(event.currentTarget);void save(s => ({...s, settings: {...s.settings, uiCustomization: {
        ...row(s.settings.uiCustomization), navPlacement: value(data, "layout"), sidebarCollapsed: data.has("collapseSidebar") || value(data, "layout") === "compact",
        hiddenTabs: views.filter(view => view !== "Overview" && view !== "Data & settings" && !data.has("view-" + viewIds[view])).map(view => viewIds[view]),
        hiddenWidgets: widgets.filter(widget => !data.has("widget-" + widget.id)).map(widget => widget.id)
      }}}));}}><fieldset disabled={busy}>
        <Select name="layout" label="Desktop navigation position" initial={field(ui, "navPlacement") || "left"} options={layouts} />
        <Check name="collapseSidebar" label="Use a collapsed desktop sidebar" initial={ui.sidebarCollapsed === true || ui.navPlacement === "compact" && ui.sidebarCollapsed !== false} />
        <details className="settings-disclosure"><summary><Icon name="layers" /><span>Visible sections</span></summary><div className="preference-grid">{views.filter(view => !["Overview","Data & settings","Assistant"].includes(view)).map(view =>
          <Check key={view} name={"view-" + viewIds[view]} label={view} initial={!((ui.hiddenTabs as string[] | undefined) ?? []).includes(viewIds[view])} />)}</div></details>
        <details className="settings-disclosure"><summary><Icon name="overview" /><span>Dashboard cards</span></summary><div className="preference-grid">{widgets.map(widget =>
          <Check key={widget.id} name={"widget-" + widget.id} label={widget.name} initial={!((ui.hiddenWidgets as string[] | undefined) ?? []).includes(widget.id)} />)}</div></details>
        <button className="primary" type="submit"><Icon name="check" /><span>Save navigation preferences</span></button>
      </fieldset></form>
      <details className="settings-disclosure"><summary><Icon name="sliders" /><span>Rearrange navigation</span></summary><div className="navigation-order">{navGroups.map(group => {
        const ids = new Set(group.views.map(view => viewIds[view]));
        const groupOrder = order.filter(id => ids.has(id));
        return <section key={group.label}><h3>{group.label}</h3>{groupOrder.map((id,index) => {
          const label = views.find(view => viewIds[view] === id) || id;
          const move = (delta: number) => save(s => {
            const next = [...order], origin = next.indexOf(id), target = next.indexOf(groupOrder[index + delta]);
            if (target < 0) return s;
            [next[origin], next[target]] = [next[target], next[origin]];
            return {...s,settings:{...s.settings,uiCustomization:{...row(s.settings.uiCustomization),tabOrder:next}}};
          });
          return <div className="button-row" key={id}><span>{label}</span>
            <button disabled={busy || index === 0} onClick={() => move(-1)} aria-label={"Move " + label + " up"}><Icon name="up" /></button>
            <button disabled={busy || index + 1 === groupOrder.length} onClick={() => move(1)} aria-label={"Move " + label + " down"}><Icon name="down" /></button></div>;
        })}</section>;
      })}</div></details>
    </Panel>}
    {section === "Reports & exports" && <Panel title="Downloads">
      <div className="button-row"><button onClick={() => {
        try {download("Finance_Atlas_Audit_" + month + ".xlsx", auditWorkbook(ledger, month, asOf));setExportMessage("The workbook was generated locally.");}
        catch (error) {setExportMessage(error instanceof Error ? error.message : "Could not generate the workbook.");}
      }}><Icon name="download" /><span>Export audit workbook XLSX</span></button><button onClick={() => {
        const m = cashMetrics(ledger, month, asOf);
        download("Finance_Atlas_Report_" + month + ".csv", new Blob([csvEncode([["Period", m.start, m.end], ["Income", m.income / 100], ["Spending", m.spending / 100], ["Net savings", m.savings / 100],
          ["Actual cash outflow", m.outflow / 100], ["Expected cash outflow", m.expectedOutflow / 100], ["Category", "Planned", "Actual"],
          ...ledger.categories.expense.map(c => [c, row(row(ledger.budgets[month]).expense)[c] ?? 0, categoryActual(ledger, month, "expense", c, asOf) / 100])])], {type: "text/csv"}));
      }}><Icon name="download" /><span>Download monthly report</span></button><button onClick={() => window.print()}><Icon name="print" /><span>Print this view</span></button>
        <button onClick={() => download("Finance_Atlas_Transactions.csv", new Blob([csvEncode([["ID", "Date", "Type", "Amount", "Account", "Destination", "Category", "Notes"],
          ...ledger.transactions.map(t => [t.id, t.date, t.type, t.amount, accountName(ledger, t.accountId), accountName(ledger, t.toId), t.category, t.note])])], {type: "text/csv"}))}><Icon name="download" /><span>Export transactions CSV</span></button>
        <button onClick={() => download("Finance_Atlas_Audit.csv", new Blob([csvEncode([["When", "Change", "Revision"], ...rows(cfg.auditTrail).map(item => [item.at, item.changes, item.to])])], {type: "text/csv"}))}><Icon name="download" /><span>Export audit log</span></button></div>
      {exportMessage && <p className="muted">{exportMessage}</p>}
      <Table headers={["When", "Change"]}>{rows(cfg.auditTrail).slice(-15).reverse().map((item, i) => <tr key={field(item, "id") || i}><td>{field(item, "at")}</td><td>{field(item, "changes")}</td></tr>)}</Table>
    </Panel>}
    {category && <Editor title="Add or merge category" {...props} close={() => setCategory(false)} onSave={data => save(s => {
      const kind = value(data, "kind") as "expense" | "income", name = value(data, "name"), old = value(data, "old");
      if (!name || name.length > 80 || ["__proto__", "constructor", "prototype"].includes(name.toLowerCase())) throw new Error("Enter a valid category name.");
      if (old === name) return s;
      if (old === "Money Given" && s.loans.some(l => l.category === old)) throw new Error("Money Given identifies lending plans. Keep that category while those plans exist.");
      const next = structuredClone(s);
      next.categories[kind] = [...new Set([...next.categories[kind].filter(c => c !== old), name])];
      if (!old) return next;
      for (const t of next.transactions) if (t.category === old && (kind === "income" ? t.type === "income" : t.type === "expense" || t.type === "refund")) t.category = name;
      if (kind === "expense") for (const collection of [next.loans, rows(next.settings.servicePlans), rows(next.settings.billRules), rows(settingsV6(next).merchantTemplates)])
        for (const item of collection) if (item.category === old) item.category = name;
      for (const budget of Object.values(next.budgets)) {
        const categories = row(row(budget)[kind]);
        if (Object.hasOwn(categories, old)) {categories[name] = (minor(Number(categories[name]) || 0) + minor(categories[old])) / 100;delete categories[old];}
      }
      return next;
    })}><Select name="kind" label="Category group" initial="expense" options={[{id: "expense", name: "Expense"}, {id: "income", name: "Income"}]} />
      <Input name="name" label="Category name / merge destination" maxLength={80} /><Select name="old" label="Rename / merge an existing category" required={false}
        options={[...new Set([...ledger.categories.expense, ...ledger.categories.income])].map(c => ({id: c, name: c}))} />
      <p className="editor-note">Merging moves the category links and combines budget allocations. Transaction amounts and payment histories stay intact.</p></Editor>}
    {template && <Editor title="Quick entry template" {...props} close={() => setTemplate(false)} onSave={data => save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s),
      merchantTemplates: [...rows(settingsV6(s).merchantTemplates), {id: crypto.randomUUID(), name: value(data, "name"), type: value(data, "type"), accountId: value(data, "account"),
        amount: amount(data, "amount"), category: value(data, "category"), note: value(data, "note")} ]}}}))}>
      <Input name="name" label="Template name" maxLength={100} /><Select name="type" label="Type" initial="expense" options={[{id: "expense", name: "Expense"}, {id: "income", name: "Income"}]} />
      <Input name="amount" label="Usual amount ₹" initial={0} /><Select name="account" label="Account" options={ledger.accounts.map(a => ({id: a.id, name: a.name}))} />
      <Select name="category" label="Category" options={[...new Set([...ledger.categories.expense, ...ledger.categories.income])].map(c => ({id: c, name: c}))} /><Input name="note" label="Notes / tags" required={false} />
    </Editor>}
    {encrypted && <Editor title="Unlock backup for preview" {...props} close={() => setEncrypted("")} submit="Preview restore" onSave={async data => {
      try {const restored = await openEncryptedBackup(encrypted, String(data.get("passphrase") ?? ""));previewRestore(restored);return true;}
      catch (error) {if (error instanceof DOMException && error.name === "OperationError") throw Error("The backup passphrase is incorrect or the file was damaged.");throw error;}
    }}><Input name="passphrase" label="Backup passphrase" type="password" /></Editor>}
    {deviceBackup && <Editor title="Restore device backup" {...props} busy={busy || deviceBusy}
      close={() => setDeviceBackup(null)} submit="Restore device library" onSave={data => useDeviceBackup(async signal => {
        setLibraryRestore("Restoring device library. If interrupted, inspect the destination before trying again.");
        let count: number;
        try {count = await restoreDeviceRecords(await deviceBackup.text(), String(data.get("passphrase") ?? ""), envelope, vaultKey, signal);signal.throwIfAborted();}
        catch (error) {if (!signal.aborted) setLibraryRestore("Restore not confirmed. Inspect the device library before retrying; a previously completed ledger restore remains in place.");throw error;}
        setLibraryRestore(count + " encrypted device records restored. Check the restored documents and Assistant history.");
        window.dispatchEvent(new Event("atlas-documents-changed"));
        window.dispatchEvent(new Event("atlas-device-library-restored"));
        return count + " encrypted device records restored.";
      })}>
      <p>This adds records only if this vault's device library is empty. The ledger stays as it is.</p>
      <Input name="passphrase" label="Original vault passphrase" type="password" maxLength={128} />
      {deviceMessage && <p role="status">{deviceMessage}</p>}
    </Editor>}
    {pastDevice && <Editor title="Export device records from this vault" {...props} busy={busy || deviceBusy}
      close={() => setPastDevice(null)} submit="Download encrypted device backup" onSave={data => useDeviceBackup(async signal => {
        try {return await downloadDevice(pastDevice, await deriveKey(String(data.get("passphrase") ?? ""), pastDevice.salt), signal);}
        catch (error) {if (error instanceof DOMException && error.name === "OperationError") throw Error("The original vault passphrase is incorrect.");throw error;}
      })}>
      <p>Export documents and chats that still belong to this earlier vault on this device.</p>
      <Input name="passphrase" label="Original vault passphrase" type="password" maxLength={128} />
      {deviceMessage && <p role="status">{deviceMessage}</p>}
    </Editor>}
    {recovery && <Editor title="Local recovery snapshots" {...props} close={() => setRecovery(null)}>
      {recovery.map(item => <div className="button-row section-gap" key={item.day}><span>{item.day}</span><button onClick={() => {setRecovery(null);setEncrypted(serializeEnvelope(item.envelope));}}>Preview restore</button>
        {base64(item.envelope.salt) !== base64(envelope.salt) && <button onClick={() => {setDeviceMessage("");setRecovery(null);setPastDevice(item.envelope);}}>Export device records</button>}</div>)}
      {!recovery.length && <p className="muted">A local recovery copy is created shortly after saving or opening the workspace.</p>}</Editor>}
    {securityModal === "passkey" && <Editor title="Enroll biometric passkey" {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Enroll passkey" onSave={async data => {
        setSecurityBusy(true);setSecurityError("");
        try {
          const slot = await enrollPasskey(envelope, String(data.get("passphrase") ?? ""), cloudEmail || "Finance Atlas Vault");
          setPasskeySlot(slot);
          setSecurityNotice("Biometric passkey registered for fast unlock on this device.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Verify your current vault passphrase to bind a device biometric passkey (Touch ID, Face ID, or Windows Hello). Your passphrase stays on-device.</p>
      <Input name="passphrase" label="Current vault passphrase" type="password" maxLength={128} />
      {securityError && <p className="error" role="alert">{securityError}</p>}
    </Editor>}
    {securityModal === "recovery" && <Editor title={recoveryCreatedAt ? "Rotate recovery key" : "Create recovery key"} {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Generate recovery key" onSave={async data => {
        setSecurityBusy(true);setSecurityError("");
        try {
          const result = await createRecoverySlot(envelope, String(data.get("passphrase") ?? ""));
          setRecoveryCreatedAt(result.createdAt);
          setGeneratedRecoveryKey(result.recoveryKey);
          setCopiedRecovery(false);
          setSecurityNotice("One-time recovery key created. Copy or download it now.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Verify your current vault passphrase to create a single offline recovery key slot on this device.</p>
      <Input name="passphrase" label="Current vault passphrase" type="password" maxLength={128} />
      {securityError && <p className="error" role="alert">{securityError}</p>}
    </Editor>}
    {securityModal === "rekey" && rekeyPassphrase && <Editor title="Change vault passphrase" {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Rotate passphrase" onSave={async data => {
        const currentPass = String(data.get("currentPassphrase") ?? "");
        const nextPass = String(data.get("nextPassphrase") ?? "");
        const confirmPass = String(data.get("confirmPassphrase") ?? "");
        if (nextPass.length < 12 || nextPass !== confirmPass) {
          throw new Error("Choose a new passphrase of at least 12 characters and confirm it.");
        }
        setSecurityBusy(true);
        try {
          await rekeyPassphrase(currentPass, nextPass);
          setPasskeySlot(null);
          setRecoveryCreatedAt(null);
          setGeneratedRecoveryKey("");
          setSecurityNotice("Passphrase changed and local records re-encrypted. Re-enroll passkey or recovery key if used.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Re-encrypts your ledger and local documents with a fresh salt. Existing passkeys and recovery kits on this device will need to be re-created afterward.</p>
      <Input name="currentPassphrase" label="Current passphrase" type="password" maxLength={128} />
      <div className="atlas-rekey-field">
        <label>New passphrase
          <input name="nextPassphrase" type="text" minLength={12} maxLength={128} required value={rekeyDraft}
            onChange={e => setRekeyDraft(e.target.value)} placeholder="At least 12 characters" />
        </label>
        <button type="button" onClick={() => setRekeyDraft(generateStrongPassphrase())}><Icon name="key" /><span>Generate strong</span></button>
      </div>
      <Input name="confirmPassphrase" label="Confirm new passphrase" type="password" maxLength={128} />
    </Editor>}
  </>;
}

export function ReportView({ledger, month, asOf}: FeatureProps) {
  const metrics = cashMetrics(ledger, month, asOf), position = netPosition(ledger, asOf);
  return <div className="stack"><Panel title={"Finance Atlas · " + monthLabel(month)} subtitle={metrics.start + " to " + metrics.end}
    action={<button onClick={() => window.print()}><Icon name="print" /><span>Print monthly report</span></button>}>
    <Stats items={[["Income", metrics.income], ["Spending", metrics.spending], ["Net savings", metrics.savings], ["Net position", position.net]]} />
    <dl className="compact-details"><dt>Actual inflow</dt><dd>{money(metrics.inflow)}</dd><dt>Actual cash outflow</dt><dd>{money(metrics.outflow)}</dd>
      <dt>Expected outflow</dt><dd>{money(metrics.expectedOutflow)}</dd><dt>Projected cash surplus</dt><dd>{money(metrics.projectedCashSurplus)}</dd>
      <dt>Bank EMIs paid</dt><dd>{money(metrics.bankEmiPaid)}</dd><dt>Card EMIs posted</dt><dd>{money(metrics.cardEmiPosted)}</dd>
      <dt>Missing loan principal balances</dt><dd>{position.unknown}</dd></dl>
    </Panel><Panel title="Spending by category"><Table headers={["Category", "Planned", "Actual", "Difference"]}>
      {ledger.categories.expense.map(category => {
        const planned = minor(Number(row(row(ledger.budgets[month]).expense)[category]) || 0, 20_000_000_000), actual = categoryActual(ledger, month, "expense", category, asOf);
        const diff = planned - actual;
        return <tr key={category}><td>{category}</td><td className="number">{money(planned)}</td><td className="number">{money(actual)}</td><td className={"number" + (diff > 0 ? " atlas-amt-pos" : diff < 0 ? " over-budget" : "")}>{money(diff)}</td></tr>;
      })}</Table></Panel>
    <Panel title="Largest expenses"><Table headers={["Date", "Description", "Category", "Amount"]}>{metrics.posted.filter(t => t.type === "expense" && t.signed > 0)
      .sort((a, b) => b.signed - a.signed).slice(0, 10).map(t => <tr key={t.id}><td>{t.date}</td><td>{t.note}</td><td>{t.category}</td><td className="number">{money(t.signed)}</td></tr>)}</Table></Panel>
    <Panel title="Upcoming cash payments"><Table headers={["Due", "Payment", "Amount"]}>{metrics.expected.filter(e => e.impact === "out").map(item =>
      <tr key={item.id}><td>{item.date}</td><td>{item.name}</td><td className="number">{money(item.amount)}</td></tr>)}</Table></Panel>
  </div>;
}
