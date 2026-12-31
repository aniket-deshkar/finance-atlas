"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Switch } from "@chakra-ui/react";
import { useReducedMotion } from "motion/react";
import { SlidingTabs, StatusBadge } from "./components-21st";
import { addEntry, balance, field, hasReversal, minor, money, monthLabel, monthShift, row, rows, type Account, type Entry, type Ledger, type Row } from "../lib/ledger";
import { cardCycle, cardUsage, cashMetrics, categoryActual, debtRows, matchRecordedBills, netWorthMetrics, reconcileBalance,
  repeatingPayments, settingsV6, simulateDebt, sum } from "../lib/finance";
import {debtOptimizerCompare, ledgerDoctorReport, merchantClusters, mergeMerchantAlias, sharedBalances} from "../lib/intelligence";
import {canonicalMerchantName} from "../lib/quick-add";
import {buildCalendarIcs, defaultUpiVpa} from "../lib/ics";
import { attachReceipt, base64, decodeStatementFile, detectStatementAccount, download, importStatement, inferStatementDateOrder, inferStatementRowSuggestion, receiptArchive, reviewStatement, statementColumns, statementMatchIndex, statementMatches, unbase64, type Staged, type StatementColumns } from "../lib/files";
import { accountName, amount, Check, dateText, DateField, Editor, Input, Panel, Select, Stats, Table, value, type FeatureProps } from "./feature-ui";
import { createRecoveryShare, createRecoverySlot, enrollPinSlot, forgetSession, generateStrongPassphrase, hasPinSlot, hasRecoverySlot, removePinSlot, removeRecoverySlot, type Envelope } from "../lib/vault";
import { enrollPasskey, getEnrolledPasskeys, passkeySupported, removePasskey, type PasskeySlot } from "../lib/passkey";
import { cloudConfigured, cloudConnected } from "../lib/cloud";
import { deleteCloudRecoverySlot, readCloudRecoveryStatus, saveCloudRecoverySlot, type CloudRecoveryStatus } from "../lib/cloud-sync";
import { appsScriptOtpTemplate, enrollAppsScriptRecovery, readAppsScriptConfig, removeAppsScriptConfig, revokeAppsScriptRecovery, type AppsScriptRecoveryConfig } from "../lib/apps-script-otp";
import { googleWorkspaceAvailable, syncFollowupsToGoogleTasks, syncLedgerToGoogleCalendar } from "../lib/google-workspace";
import {
  collectPushReminderSchedules, disableWebPushNotifications, dispatchWebPushReminders,
  enableWebPushNotifications, readRemotePushStatus, selectDuePushSchedules,
  syncRemotePushSchedules, webPushVapidKey, type PushStatusResponse
} from "../lib/push-notifications";
import { documentDigest, prepareDocument } from "./document-index";
import { readPdf, rowKey, statementCsvFromText } from "../lib/documents";
import {
  defaultSidebarSection, defaultSubtabGroup, groupDisplayName, layouts, navGroups, orderedViews, sidebarPlacement,
  viewIcons, viewIds, views, viewTones, widgets, type IconTone, type NavGroupId, type View
} from "../lib/navigation";
import {FileIntake, PdfUnlock} from "./file-intake";
import {collectionTag, rememberedCollections, suggestedCollection, transactionTags} from "../lib/finance-answers";
import { Icon } from "./icons";

export function DebtView(props: FeatureProps) {
  const {ledger, asOf, save, busy} = props;
  const [editing, setEditing] = useState<Row | null>(null);
  const [refiApr, setRefiApr] = useState("9.5");
  const [refiFee, setRefiFee] = useState("1500");
  const debts = debtRows(ledger, asOf), cards = ledger.accounts.filter(a => a.type === "credit"), extra = minor(Number(ledger.settings.debtExtra) || 0);
  const snowball = simulateDebt(debts, extra, "snowball"), avalanche = simulateDebt(debts, extra, "avalanche");
  const v2 = debtOptimizerCompare(ledger, asOf, Number(refiApr) || 9.5, Math.round((Number(refiFee) || 0) * 100), extra || 200_000);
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
    <Panel title="Debt optimiser v2 · Refinance & 12-month utilisation" subtitle="Compare minimum payments vs extra payoff, refinance balance-transfer savings, and card utilisation">
      <div className="filter-row">
        <label>Refinance / Balance-transfer APR %<input type="number" step="0.1" value={refiApr} onChange={e => setRefiApr(e.target.value)} /></label>
        <label>Processing / transfer fee ₹<input type="number" value={refiFee} onChange={e => setRefiFee(e.target.value)} /></label>
      </div>
      <div className="plan-grid">
        <article className="plan-card"><h3>Minimums vs +{money(extra || 200_000)}/mo</h3>
          <strong>{v2.interestSavedWithExtra > 0 ? `${money(v2.interestSavedWithExtra)} interest saved` : "Add APRs above to simulate"}</strong>
          <p className="muted">Minimums: {v2.minimumOnly.months || "—"} mo · Accelerated: {v2.withExtra.months || "—"} mo</p>
        </article>
        <article className="plan-card"><h3>Refinance / Balance transfer at {refiApr}%</h3>
          <strong>{v2.refinanceNetSavings > 0 ? `${money(v2.refinanceNetSavings)} net savings` : "No interest gain after fees"}</strong>
          <p className="muted">Payoff in {v2.refinanced.months || "—"} months</p>
        </article>
      </div>
      {v2.cards.length > 0 && <Table headers={["Card", "Current util", "3m est.", "6m est.", "12m est."]}>
        {v2.cards.map(c => <tr key={c.id}><td>{c.name}</td><td>{c.currentUtil.toFixed(1)}%</td>
          <td>{c.forecast[3]?.utilization ?? 0}%</td><td>{c.forecast[6]?.utilization ?? 0}%</td><td>{c.forecast[11]?.utilization ?? 0}%</td></tr>)}
      </Table>}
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

export function InsightsView({ledger, month, asOf, save, busy}: FeatureProps) {
  const metrics = cashMetrics(ledger, month, asOf), repeat = repeatingPayments(ledger, asOf);
  const {position, worth, investments, complete} = netWorthMetrics(ledger, asOf);
  const shared = sharedBalances(ledger, asOf);
  const clusters = merchantClusters(ledger, asOf);
  const [mergeCanonical, setMergeCanonical] = useState("");
  const [mergeAlias, setMergeAlias] = useState("");
  const tags = new Map<string, {amount: number; count: number}>(), merchants = new Map<string, number>();
  for (const entry of metrics.posted) {
    const signed = entry.type === "income" || entry.type === "refund" ? -entry.signed : entry.type === "expense" ? entry.signed : 0;
    for (const tag of transactionTags(entry)) {
      const item = tags.get(tag.toLowerCase()) ?? {amount: 0, count: 0};
      item.amount += signed;item.count++;tags.set(tag.toLowerCase(), item);
    }
    if (entry.type === "expense" || entry.type === "refund") {
      const merchant = canonicalMerchantName(entry.note ?? "", ledger) || (entry.note ?? "").split(/[·|#]/)[0].trim() || entry.category || "Other";
      merchants.set(merchant, (merchants.get(merchant) ?? 0) + (entry.type === "refund" ? -entry.signed : entry.signed));
    }
  }
  return <div className="stack"><Stats items={[["Known net worth", worth, complete ? "As of " + asOf : "Some balances or prices are missing"],
    ["Savings rate", metrics.income ? (metrics.savings / metrics.income * 100).toFixed(1) + "%" : "No income"], ["Repeating payments / month", sum(repeat.map(r => r.monthly))], ["Annual recurring estimate", sum(repeat.map(r => r.monthly)) * 12]]} />
    {shared.length > 0 && <Panel title="Settle-up · Shared expenses & Money Given" subtitle="Net balances by person and #collection across your ledger">
      <Table headers={["Person / Group", "Charged", "Repaid", "Net balance", ""]}>
        {shared.map(item => <tr key={item.key}><td><strong>{item.label}</strong><small>{item.entries} entries</small></td>
          <td>{money(item.charges)}</td><td>{money(item.repaid)}</td>
          <td><StatusBadge tone={item.netOwed > 0 ? "warning" : item.netOwed < 0 ? "info" : "success"} dot>
            {item.netOwed > 0 ? `Owes you ${money(item.netOwed)}` : item.netOwed < 0 ? `You owe ${money(Math.abs(item.netOwed))}` : "Settled"}
          </StatusBadge></td>
          <td>{item.netOwed > 0 && ledger.accounts.some(a => a.type !== "credit") && <button type="button" disabled={busy} onClick={() => {
            const bank = ledger.accounts.find(a => a.type !== "credit")!;
            if (!window.confirm(`Record ${money(item.netOwed)} settlement from ${item.label} into ${bank.name}?`)) return;
            void save(s => addEntry(s, {
              id: crypto.randomUUID(), type: "refund", date: asOf, amount: item.netOwed / 100, accountId: bank.id,
              category: s.categories.expense[0] || "Other Expenses",
              ...(item.kind === "person" ? {person: item.label} : {collection: item.label.replace(/^#/, "")}),
              note: `Settlement · ${item.label}`
            }, asOf));
          }}>Mark settled</button>}</td></tr>)}
      </Table>
    </Panel>}
    <Panel title="Merchant normalization & cleanup" subtitle="Merge fragmented merchant names (e.g. SWIGGY* & swiggy.in) cleanly">
      <form className="filter-row" onSubmit={e => {
        e.preventDefault();
        if (!mergeCanonical.trim() || !mergeAlias.trim()) return;
        void save(s => mergeMerchantAlias(s, mergeCanonical, [mergeAlias])).then(ok => {if (ok) {setMergeAlias("");setMergeCanonical("");}});
      }}>
        <label>Raw merchant to rename
          <select value={mergeAlias} onChange={e => {setMergeAlias(e.target.value); if (!mergeCanonical) setMergeCanonical(e.target.value);}}>
            <option value="">Choose raw merchant…</option>
            {clusters.map(c => <option key={c.raw} value={c.raw}>{c.raw} ({c.count}× · {money(c.total)})</option>)}
          </select>
        </label>
        <label>Canonical merchant name<input value={mergeCanonical} onChange={e => setMergeCanonical(e.target.value)} placeholder="e.g. Swiggy" maxLength={80} /></label>
        <button type="submit" className="primary" disabled={busy || !mergeAlias || !mergeCanonical.trim()}>Merge &amp; save rule</button>
      </form>
    </Panel>
    <div className="plan-grid"><Panel title="What you own and owe"><dl className="compact-details"><dt>Bank & cash</dt><dd>{money(position.cash)}</dd><dt>Card credit balances</dt><dd>{money(position.cardCredits)}</dd><dt>Additional assets</dt><dd>{money(position.other)}</dd><dt>Investments</dt><dd>{money(investments.marketValue)}</dd><dt>Known debts</dt><dd>{money(position.debt)}</dd>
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
  const matchAccount = staged[0]?.statementAccountId;
  const matchesByAmount = useMemo(() => matchAccount ? statementMatchIndex(ledger, matchAccount) : undefined, [ledger, matchAccount]);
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
      <div className="filter-row">
        {rows(cfg.csvPresets).length > 0 && <label>Saved bank / broker CSV preset
          <select value="" onChange={e => {
            const preset = rows(cfg.csvPresets).find(p => p.id === e.target.value);
            if (!preset) return;
            setColumns({...columns, ...row(preset.columns)} as StatementColumns);
            setDateOrder((field(preset, "dateOrder") as "day-first" | "month-first") || dateOrder);
            setNotice(`Applied preset “${field(preset, "name")}”. Click Preview transactions to rebuild.`);
          }}>
            <option value="">Choose saved preset…</option>
            {rows(cfg.csvPresets).map(p => <option key={field(p, "id")} value={field(p, "id")}>{field(p, "name")}</option>)}
          </select>
        </label>}
        <button type="button" disabled={busy || !columns} onClick={() => {
          const presetName = window.prompt("Name this CSV column preset (e.g. HDFC Savings, Zerodha Coin):");
          if (!presetName?.trim()) return;
          void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s),
            csvPresets: [...rows(settingsV6(s).csvPresets).filter(p => field(p, "name") !== presetName.trim()), {id: crypto.randomUUID(), name: presetName.trim(), columns, dateOrder}]}}}));
        }}>Save mapping preset</button>
      </div>
      <details open={!staged.length && Boolean(account)}>
        <summary><span>Column mapping and date format</span><Icon name="down" className="atlas-summary-caret" /></summary>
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
      <summary><span>{issues.length} {issues.length === 1 ? "row was" : "rows were"} skipped during parsing</span><Icon name="down" className="atlas-summary-caret" /></summary>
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
          {!item.match && <details><summary><span>{item.entry.person || item.entry.collection ? [item.entry.person, item.entry.collection && "#" + item.entry.collection].filter(Boolean).join(" · ") : "Person or collection"}</span><Icon name="down" className="atlas-summary-caret" /></summary>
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
          <option value="">Create new entry if included</option>{statementMatches(ledger, item, matchesByAmount).map(t =>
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
          const outcomes = Object.fromEntries(staged.filter(line => line.selected || line.match).map(line => [rowKey(line),line.match || line.entry.id]));
          const batch = {id,name:file.name,kind:"Statement" as const,pages:file.pages,date:asOf,accountId,staged,outcomes,statementMapping:{columns,dateOrder,debitPositive}};
          const saved = await save(s => importStatement(s,staged.map(line => ({
            ...line,entry:{...line.entry,importDocumentId:id,importRowKey:rowKey(line)}
          })),file.name,"",asOf,false),true,async () => (await prepareDocument(scope,vaultKey,batch,file.bytes)).update);
          if (saved) {
            setStaged([]);setFile(null);setColumns(null);setIssues([]);
            setNotice(selected + (selected === 1 ? " row" : " rows") + " imported or matched. The encrypted original is in Documents.");
          }
        } catch (problem) {setError(problem instanceof Error ? problem.message : "Could not save the local statement.");}
        finally {saving.current = false;setWorking(false);}
      }}>Import reviewed statement</button></>}
    </Panel>
    {password && <PdfUnlock key={String(password.wrong)} filename={password.name} wrong={password.wrong}
      onUnlock={value => {passwordRef.current = null;setPassword(null);password.resolve(value);}}
      onSkip={() => {passwordRef.current = null;setPassword(null);password.cancel();}} />}
    {account && <details className="atlas-secondary-task"><summary><span>Confirm current balance</span><Icon name="down" className="atlas-summary-caret" /></summary>
      <form className="filter-row" key={accountId} onSubmit={e => {e.preventDefault();const data = new FormData(e.currentTarget);void save(s => reconcileBalance(s, accountId, amount(data, "balance"), value(data, "date"), asOf));}}>
        <BalanceFields ledger={ledger} account={account} asOf={asOf} /><button disabled={busy}>Confirm balance</button></form>
    </details>}
    <details className="atlas-secondary-task"><summary><span>Legacy statement archive</span><Icon name="down" className="atlas-summary-caret" /></summary><Table headers={["File", "Account", "Imported", ""]}>{rows(ledger.settings.statementArchives).map(item =>
      <tr key={field(item, "id")}><td>{field(item, "name")}</td><td>{accountName(ledger, item.accountId)}</td><td>{field(item, "importedAt")}</td><td><button onClick={() => download(field(item, "name"), new Blob([field(item, "text")], {type: "text/csv"}))}>Download original</button></td></tr>)}</Table>
      <p className="muted">{Object.keys(reconciled).length} entries reconciled. New originals are stored in Documents and sync safely when cloud sync is active.</p>
    </details>
  </div>;
}

export function BalanceFields({ledger, account, asOf}: {ledger: Ledger; account: Account; asOf: string}) {
  const [date,setDate] = useState(asOf);
  const [confirmed,setConfirmed] = useState("");
  const valid = date >= account.openingDate && date <= asOf && date.length === 10;
  const recorded = valid ? balance(ledger,account,date) : 0;
  const delta = /^-?\d{1,13}(?:\.\d{1,2})?$/.test(confirmed.trim()) && Math.abs(Number(confirmed)) <= 10_000_000_000
    ? minor(Number(confirmed)) - recorded : null;
  return <>
    <DateField name="date" label="Balance date" initial={date} min={account.openingDate} max={asOf} onValueChange={setDate} />
    <label>{account.type === "credit" ? "Confirmed outstanding ₹" : "Confirmed balance ₹"}
      <input inputMode="decimal" name="balance" required value={confirmed} onChange={event => setConfirmed(event.target.value)} />
    </label>
    <p className="editor-note" aria-live="polite">{valid ? "Recorded on " + date + " · " + money(recorded) : "Choose a date since opening."}
      {valid && delta !== null && (delta === 0 ? " · No change" : " · Adjustment " + (delta > 0 ? "+" : "") + money(delta))}</p>
  </>;
}

function TransactionPicker({ledger, purchases = false, onPick}: {ledger: Ledger; purchases?: boolean; onPick?: (id:string) => void}) {
  const [search,setSearch] = useState("");
  const [page,setPage] = useState(0);
  const [selected,setSelected] = useState("");
  const matches = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/);
    return ledger.transactions.filter(item => {
      if (purchases && item.type !== "expense") return false;
      const text = [item.date, item.note, item.category, item.amount, item.type].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    }).sort((a,b) => b.date.localeCompare(a.date));
  },[ledger.transactions,purchases,search]);
  const size = 50;
  const choose = (id:string) => {setSelected(id);onPick?.(id);};
  function move(next:number) {setPage(next);choose("");}
  return <div className="atlas-picker">
    <label>Find a transaction<input type="search" placeholder="Merchant, date or amount" value={search}
      onChange={event => {setSearch(event.target.value);move(0);}} /></label>
    <label>{purchases ? "Original purchase" : "Transaction"}
      <select name="transaction" required value={selected} onChange={event => choose(event.target.value)}>
        <option value="">{matches.length ? "Choose an entry" : "No matching entries"}</option>
        {matches.slice(page*size,(page+1)*size).map(t =>
          <option key={t.id} value={t.id}>{t.date} · {t.note || t.category || t.type} · {money(minor(t.amount))}</option>)}
      </select>
    </label>
    {matches.length > size && <div className="button-row">
      <button type="button" disabled={!page} onClick={() => move(page-1)}>Previous</button>
      <span aria-live="polite">{page+1} of {Math.ceil(matches.length / size)}</span>
      <button type="button" disabled={(page+1)*size >= matches.length} onClick={() => move(page+1)}>Next</button>
    </div>}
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
    })}><TransactionPicker ledger={ledger} purchases />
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
  const [transaction, setTransaction] = useState(""), [error, setError] = useState("");
  return <div className="stack"><Panel title="Receipts & attachments" subtitle="Files are encrypted with your ledger and included in its backups"
    action={<button onClick={() => download("Finance_Atlas_Full_Archive.zip", receiptArchive(ledger))}><Icon name="download" /><span>Export unencrypted receipts ZIP</span></button>}>
    <div className="filter-row"><TransactionPicker ledger={ledger} onPick={setTransaction} />
      <label>Attach image / PDF<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={busy || !transaction}
        onChange={async e => {const file = e.target.files?.[0];e.target.value = "";if (!file) return;setError("");
          try {const next = await attachReceipt(ledger, transaction, file), receipt = rows(next.receipts).at(-1)!;await save(s => {
            if (!s.transactions.some(t => t.id === transaction)) throw new Error("The transaction is no longer available.");
            return {...s, receipts: [...rows(s.receipts), receipt]};
          });} catch (problem) {setError(problem instanceof Error ? problem.message : "Could not attach file.");}
        }} /></label></div>{error && <p className="error">{error}</p>}
    {rows(ledger.receipts).length > 0 ? <Table headers={["File", "Transaction", "Size", ""]}>{rows(ledger.receipts).map(receipt => <tr key={field(receipt, "id")}><td>{field(receipt, "name")}</td>
      <td>{ledger.transactions.find(t => t.id === receipt.txId)?.note || "Imported attachment"}</td><td>{Math.round(Number(receipt.size) / 1024)} KB</td>
      <td><div className="button-row"><button onClick={() => download(field(receipt, "name"), new Blob([unbase64(field(receipt, "data"))], {type: field(receipt, "type")}))}><Icon name="download" /><span>Download file</span></button>
        <button disabled={busy} onClick={() => save(s => ({...s, receipts: rows(s.receipts).filter(r => r.id !== receipt.id)}), true)}><Icon name="trash" /><span>Remove attachment</span></button></div></td></tr>)}</Table> :
      <p className="empty-copy">Choose a transaction above to attach your first receipt.</p>}
    </Panel></div>;
}

const catTones: IconTone[] = ["emerald", "sky", "violet", "amber", "rose", "cyan", "pink", "indigo"];

export function SettingsExtras(props: FeatureProps & {
  section: "preferences" | "security" | "reminders" | "tools"; envelope: Envelope;
  theme?: string;
  changeTheme?: (theme: string) => void;
  rekeyPassphrase?: (current: string, next: string, recovery: boolean) => Promise<void>;
}) {
  const {ledger, asOf, month, save, busy, envelope, rekeyPassphrase, section} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const cfg = settingsV6(ledger);
  const ui = row(ledger.settings.uiCustomization), savedOrder = Array.isArray(ui.tabOrder) ? ui.tabOrder as string[] : [];
  const order = [...savedOrder.filter(id => Object.values(viewIds).includes(id)), ...Object.values(viewIds).filter(id => !savedOrder.includes(id))];
  const [category, setCategory] = useState(false), [template, setTemplate] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState("");
  const [passkeySlots, setPasskeySlots] = useState<PasskeySlot[]>([]);
  const [pinStatus, setPinStatus] = useState<{createdAt: string; remainingAttempts: number} | null>(null);
  const [recoveryCreatedAt, setRecoveryCreatedAt] = useState<string | null>(null);
  const [cloudRecovery, setCloudRecovery] = useState<CloudRecoveryStatus>(null);
  const [appsScriptCfg, setAppsScriptCfg] = useState<AppsScriptRecoveryConfig | null>(null);
  const [securityModal, setSecurityModal] = useState<"passkey" | "pin" | "recovery" | "cloudRecovery" | "appsScript" | "rekey" | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityError, setSecurityError] = useState("");
  const [securityNotice, setSecurityNotice] = useState("");
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState("");
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [rekeyDraft, setRekeyDraft] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [salaryCycle, setSalaryCycle] = useState(row(ledger.settings.reportingPeriod).mode === "salary");
  const [showNew, setShowNew] = useState(false);
  useEffect(() => {
    if (section !== "security") return;
    const scope = base64(envelope.salt);
    let active = true;
    void Promise.all([
      getEnrolledPasskeys(scope),
      hasPinSlot(scope),
      hasRecoverySlot(scope),
      readAppsScriptConfig(scope),
      cloudConfigured && cloudConnected() ? readCloudRecoveryStatus(AbortSignal.timeout(15_000)).catch(() => null) : Promise.resolve(null),
    ]).then(([pks, pin, rec, script, cloudSlot]) => {
      if (!active) return;
      setPasskeySlots(pks);
      setPinStatus(pin ?? null);
      setRecoveryCreatedAt(rec ?? null);
      setAppsScriptCfg(script ?? null);
      setCloudRecovery(cloudSlot && cloudSlot.salt === scope ? cloudSlot : null);
    }).catch(() => {});
    return () => {active = false;};
  }, [section, envelope.salt, envelope.revision]);

  return <>
    {section === "security" && <><Panel title="Automatic lock">
      <form data-draft="lock" onChange={event => {event.currentTarget.dataset.dirty = "true";}} className="filter-row" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const minutes = Number(new FormData(form).get("idleMinutes"));
        void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),idleLockMinutes:minutes}}})).then(saved => {if (saved) delete form.dataset.dirty;});
      }}>
        <Select name="idleMinutes" label="Lock after inactivity" initial={String(cfg.idleLockMinutes || 0)}
          options={[{id:"0",name:"Off"},{id:"5",name:"5 minutes"},{id:"15",name:"15 minutes"},{id:"30",name:"30 minutes"},{id:"60",name:"60 minutes"}]} />
        <button disabled={busy}><Icon name="check" /><span>Save lock settings</span></button>
      </form>
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.keepTabSession !== false} disabled={busy}
        onCheckedChange={({checked}) => {
          if (!checked) void forgetSession().catch(() => {});
          void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),keepTabSession:checked}}}));
        }}>
        <Switch.HiddenInput />
        <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="sky"><Icon name="lock" /></span><span>Keep unlocked across tab refreshes</span></span>
          <small className="muted">On trusted devices, allow a refresh to resume this tab after your next unlock.</small></Switch.Label>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.lockOnHide === true} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings:{...s.settings,dailyV6:{...settingsV6(s),lockOnHide:checked}}}))}>
        <Switch.HiddenInput />
        <Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="rose"><Icon name="eyeOff" /></span><span>Lock when this tab is hidden</span></span>
          <small className="muted">Locking in one browser tab automatically locks all open Finance Atlas tabs.</small></Switch.Label>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
    </Panel><Panel title="Unlock methods" subtitle="Passkeys and recovery keys work only with this device’s saved vault.">
      {securityNotice && <p className="notice" role="status">{securityNotice}</p>}
      {generatedRecoveryKey && <div className="atlas-recovery-box" role="region" aria-label="Recovery key kit">
        <strong>Save your recovery key</strong>
        <p className="muted">Keep this code offline. It works on this device until replaced or removed. It cannot restore lost browser data.</p>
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
          <button type="button" onClick={() => {setGeneratedRecoveryKey("");setSecurityNotice("");}}>Done</button>
        </div>
      </div>}
      <div className="atlas-security-grid">
        <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="emerald"><Icon name="lock" /></span>
            <div>
              <strong>Quick PIN</strong>
              <p className="muted">{pinStatus ? `Active (${new Date(pinStatus.createdAt).toLocaleDateString("en-IN")}) · ${pinStatus.remainingAttempts} tries before auto-wipe.` : "Add a 4–8 digit numeric PIN for fast unlock on this device (auto-wipes after 5 wrong tries)."}</p>
            </div>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("pin");}}>
              <Icon name="lock" /><span>{pinStatus ? "Change PIN" : "Set quick PIN"}</span>
            </button>
            {pinStatus && <button type="button" disabled={busy || securityBusy} onClick={() => window.confirm("Remove quick PIN on this device?") && void removePinSlot(base64(envelope.salt)).then(() => {setPinStatus(null);setSecurityNotice("Quick PIN removed from this device.");})}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>
        <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="cyan"><Icon name="fingerprint" /></span>
            <div>
              <strong>Passkeys ({passkeySlots.length}/5)</strong>
              <p className="muted">{!passkeySupported() ? "WebAuthn passkeys require HTTPS or localhost." : passkeySlots.length ? `${passkeySlots.length} biometric ${passkeySlots.length === 1 ? "passkey" : "passkeys"} enrolled for fast unlock & recovery.` : "Add hardware-backed passkeys (Touch ID, Face ID, Windows Hello) for unlock & reset."}</p>
              {passkeySlots.length > 0 && <div className="atlas-security-list">
                {passkeySlots.map(slot => (
                  <div className="atlas-security-subitem" key={slot.credentialId}>
                    <span><strong>{slot.label}</strong> · {new Date(slot.createdAt).toLocaleDateString("en-IN")}</span>
                    <button type="button" disabled={busy || securityBusy} onClick={() => window.confirm(`Remove passkey "${slot.label}" from this device?`) && void removePasskey(base64(envelope.salt), slot.credentialId).then(async () => {
                      setPasskeySlots(await getEnrolledPasskeys(base64(envelope.salt)));
                      setSecurityNotice("Passkey removed from this device.");
                    })}><Icon name="trash" /><span>Remove</span></button>
                  </div>
                ))}
              </div>}
            </div>
          </div>
          <div className="button-row">
            {passkeySupported() && passkeySlots.length < 5 && <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("passkey");}}>
              <Icon name="fingerprint" /><span>{passkeySlots.length ? "Add passkey" : "Enroll passkey"}</span>
            </button>}
          </div>
        </div>
        <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="amber"><Icon name="key" /></span>
            <div>
              <strong>Recovery key</strong>
              <p className="muted">{recoveryCreatedAt ? `Active (${new Date(recoveryCreatedAt).toLocaleDateString("en-IN")}) · Unlocks vault if you forget your passphrase.` : "Save a code to unlock this device if you forget your passphrase."}</p>
            </div>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("recovery");}}>
              <Icon name="key" /><span>{recoveryCreatedAt ? "Rotate recovery key" : "Create recovery key"}</span>
            </button>
            {recoveryCreatedAt && <button type="button" disabled={busy || securityBusy} onClick={() => window.confirm("Remove this device’s recovery key? The saved code will stop working.") && void removeRecoverySlot(base64(envelope.salt)).then(() => {setRecoveryCreatedAt(null);setGeneratedRecoveryKey("");setSecurityNotice("Recovery key removed from this device.");})}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>
        {cloudConfigured && <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="sky"><Icon name="shield" /></span>
            <div>
              <strong>Cloud recovery (Google + PIN)</strong>
              <p className="muted">{!cloudConnected() ? "Sign in with Google to enable cross-device recovery protected by a 4–8 digit PIN." : cloudRecovery ? `Active (${new Date(cloudRecovery.createdAt).toLocaleDateString("en-IN")}) · ${cloudRecovery.attemptsRemaining} claim tries remaining.` : "Store a PIN-protected recovery share in your Google Cloud account for cross-device reset."}</p>
            </div>
          </div>
          <div className="button-row">
            {cloudConnected() && <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("cloudRecovery");}}>
              <Icon name="shield" /><span>{cloudRecovery ? "Update cloud recovery" : "Set up cloud recovery"}</span>
            </button>}
            {cloudConnected() && cloudRecovery && <button type="button" disabled={busy || securityBusy} onClick={() => window.confirm("Remove cloud recovery for this vault?") && void deleteCloudRecoverySlot().then(() => {setCloudRecovery(null);setSecurityNotice("Cloud recovery slot removed.");}).catch(err => setSecurityError(err instanceof Error ? err.message : "Could not remove cloud recovery."))}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>}
        <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="rose"><Icon name="mail" /></span>
            <div>
              <strong>Email OTP recovery (Apps Script)</strong>
              <p className="muted">{appsScriptCfg ? `Active (${appsScriptCfg.emailHint}) · Uses your personal Google Apps Script + Recovery PIN.` : "Connect a personal Google Apps Script Web App to reset your passphrase via a 6-digit email OTP + PIN."}</p>
            </div>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setSecurityModal("appsScript");}}>
              <Icon name="mail" /><span>{appsScriptCfg ? "Update Email OTP" : "Set up Email OTP"}</span>
            </button>
            {appsScriptCfg && <button type="button" disabled={busy || securityBusy} onClick={() => window.confirm("Disconnect Email OTP recovery?") && void revokeAppsScriptRecovery(appsScriptCfg.scriptUrl, base64(envelope.salt)).catch(() => {}).then(async () => {
              await removeAppsScriptConfig(base64(envelope.salt));
              setAppsScriptCfg(null);
              setSecurityNotice("Email OTP recovery removed.");
            })}>
              <Icon name="trash" /><span>Remove</span>
            </button>}
          </div>
        </div>
        {rekeyPassphrase && <div className="atlas-security-item">
          <div className="atlas-security-lead">
            <span className="atlas-settings-icon" data-tone="violet"><Icon name="shield" /></span>
            <div>
              <strong>Vault passphrase</strong>
              <p className="muted">Change your passphrase using the current one or your recovery key.</p>
            </div>
          </div>
          <div className="button-row">
            <button type="button" disabled={busy || securityBusy} onClick={() => {setSecurityError("");setSecurityNotice("");setRekeyDraft("");setShowNew(false);setUseRecovery(false);setSecurityModal("rekey");}}>
              <Icon name="edit" /><span>Change passphrase</span>
            </button>
          </div>
        </div>}
      </div>
    </Panel>
    <Panel title="Ledger doctor & portable accountant pack" subtitle="Scan consistency checks and export an encrypted-ready summary bundle">
      {(() => {
        const issues = ledgerDoctorReport(ledger, asOf);
        return issues.length > 0 ? <ul className="attention-items">{issues.map(issue => <li key={issue.id} className="atlas-brief-item">
          <span className="atlas-stat-icon" data-tone={issue.severity === "warning" ? "amber" : "sky"}><Icon name="shield" /></span>
          <div><strong>{issue.title}</strong><p>{issue.detail}</p></div>
        </li>)}</ul> : <p className="muted">No consistency or data-rot issues found.</p>;
      })()}
      <div className="button-row section-gap">
        <button type="button" onClick={() => download(`Finance_Atlas_Accountant_Pack_${asOf}.json`, JSON.stringify({
          exportedAt: asOf, revision: ledger.revision ?? 0, accounts: ledger.accounts.map(a => ({name: a.name, type: a.type, balance: balance(ledger, a, asOf) / 100})),
          transactionsCount: ledger.transactions.length, auditTrail: rows(cfg.auditTrail).slice(-50)
        }, null, 2))}><Icon name="download" /><span>Download accountant summary pack</span></button>
      </div>
    </Panel></>}
    {section === "preferences" && <Panel title="Appearance">
      <div className="atlas-mode" role="group" aria-label="Workspace theme">
        {(["system","light","dark"] as const).map(theme =>
          <button type="button" key={theme} aria-label={"Use " + theme + " theme"}
            aria-pressed={props.theme === theme} onClick={() => props.changeTheme?.(theme)}>
            <Icon name={theme === "dark" ? "moon" : theme === "light" ? "sun" : "sliders"} />
            {theme[0].toUpperCase() + theme.slice(1)}
          </button>)}
      </div>
      <Switch.Root unstyled className="atlas-setting-switch" checked={row(ledger.settings.appearance).reduceMotion === true} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings: {...s.settings, appearance: {...row(s.settings.appearance), reduceMotion: checked}}}))}>
        <Switch.HiddenInput aria-describedby="motion-description" />
        <div><Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="violet"><Icon name="sliders" /></span><span>Reduce animations</span></span></Switch.Label><small className="muted" id="motion-description">Limits interface motion in Finance Atlas. Your device’s reduced-motion preference always applies.</small></div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
    </Panel>}
    {section === "preferences" && <Panel title="Reporting cycle">
      <form data-draft="reporting" onChange={event => {event.currentTarget.dataset.dirty = "true";}} key={JSON.stringify([ledger.settings.reportingPeriod, cfg.reservedCash, cfg.otherAssets, cfg.rollover, cfg.rolloverMonths])} onSubmit={event => {event.preventDefault();const form = event.currentTarget;const data = new FormData(form);void save(s => ({
        ...s, settings: {...s.settings, reportingPeriod: {mode: value(data, "mode"), day: Number(value(data, "day"))},
          dailyV6: {...settingsV6(s), reservedCash: amount(data, "reserved"), otherAssets: amount(data, "assets"), rollover: data.has("rollover"), rolloverMonths: Number(value(data, "rolloverMonths"))}}})).then(saved => {if (saved) delete form.dataset.dirty;});}}>
        <fieldset disabled={busy}><div className="filter-row" onChange={e => {if (e.target instanceof HTMLSelectElement) setSalaryCycle(e.target.value === "salary");}}><Select name="mode" label="Reporting calendar" initial={field(row(ledger.settings.reportingPeriod), "mode") || "calendar"}
          options={[{id: "calendar", name: "Calendar month"}, {id: "salary", name: "Salary cycle"}]} />
          <div hidden={!salaryCycle}><Input name="day" label="Period start day" type="number" min={1} max={31} initial={Number(row(ledger.settings.reportingPeriod).day) || Number(row(ledger.settings.salary).day) || 1} /></div>
          </div><details className="settings-disclosure"><summary>Cash buffer, assets and budget rollover <Icon name="down" /></summary><div className="filter-row">
          <Input name="reserved" label="Cash buffer ₹" initial={Number(cfg.reservedCash) || 0} />
          <Input name="assets" label="Additional owned assets ₹" initial={Number(cfg.otherAssets) || 0} />
          <Input name="rolloverMonths" label="Rollover lookback months" type="number" min={1} max={60} initial={Number(cfg.rolloverMonths) || 12} /></div>
          <Check name="rollover" label="Carry unused budget between periods" initial={cfg.rollover === true} /></details>
          <button className="primary"><Icon name="check" /><span>Save preferences</span></button></fieldset></form>
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.budgetMode === "variable"} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), budgetMode: checked ? "variable" : "fixed"}}}))}>
        <Switch.HiddenInput /><div><Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="emerald"><Icon name="activity" /></span><span>Variable-income mode</span></span></Switch.Label><small className="muted">Budget against 6-month median income and calculate smoothing reserve targets for bonus/freelance months.</small></div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
    </Panel>}
    {section === "reminders" && <Panel title="Notification, UPI & .ics calendar preferences">
      <Switch.Root unstyled className="atlas-setting-switch" checked={cfg.reminders !== false} disabled={busy}
        onCheckedChange={({checked}) => void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), reminders: checked}}}))}>
        <Switch.HiddenInput /><div><Switch.Label><span className="atlas-switch-title"><span className="atlas-settings-icon" data-tone="amber"><Icon name="bell" /></span><span>In-app due reminders</span></span></Switch.Label><small className="muted">Show upcoming payments in Atlas Brief.</small></div>
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch.Root>
      <form className="filter-row section-gap" onSubmit={e => {
        e.preventDefault();
        const vpa = value(new FormData(e.currentTarget), "defaultUpiVpa");
        void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), defaultUpiVpa: vpa}}}));
      }}>
        <Input name="defaultUpiVpa" label="Default UPI ID for bill Pay intents" initial={defaultUpiVpa(ledger)} required={false} maxLength={80} />
        <button type="submit" disabled={busy}>Save UPI ID</button>
      </form>
      <div className="button-row section-gap"><button className="primary" disabled={busy} onClick={async () => {
        try {
          if (typeof Notification === "undefined") throw new Error("This browser supports in-app reminders. System notifications are unavailable here.");
          const permission = await Notification.requestPermission();
          if (permission !== "granted") {setNotificationMessage("Permission was not granted. In-app reminders remain available.");return;}
          await save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), notifications: true}}}));
          setNotificationMessage("System reminders are enabled while the workspace is open and unlocked.");
        } catch (error) {setNotificationMessage(error instanceof Error ? error.message : "Notifications could not be enabled.");}
      }}><Icon name="bell" /><span>Enable system reminders</span></button>
        <button type="button" onClick={() => download(`Finance_Atlas_Calendar_${asOf}.ics`, buildCalendarIcs(ledger, asOf, {hideAmounts: false}))}><Icon name="download" /><span>Export .ics (with ₹)</span></button>
        <button type="button" onClick={() => download(`Finance_Atlas_Calendar_Private_${asOf}.ics`, buildCalendarIcs(ledger, asOf, {hideAmounts: true}))}><Icon name="shield" /><span>Export .ics (private)</span></button>
        {googleWorkspaceAvailable() && <button type="button" disabled={busy || securityBusy} onClick={async () => {
          setSecurityBusy(true);setNotificationMessage("");
          try {
            const res = await syncLedgerToGoogleCalendar(ledger, asOf, {hideAmounts: true}, AbortSignal.timeout(45_000));
            setNotificationMessage(`Synced ${res.created} new, ${res.updated} updated reminders to Finance Atlas calendar (${res.email || "Google"}).`);
          } catch (error) {
            setNotificationMessage(error instanceof Error ? error.message : "Google Calendar sync failed.");
          } finally {setSecurityBusy(false);}
        }}><Icon name="schedule" /><span>Sync Google Calendar (private)</span></button>}
        {googleWorkspaceAvailable() && <button type="button" disabled={busy || securityBusy} onClick={async () => {
          setSecurityBusy(true);setNotificationMessage("");
          try {
            const res = await syncFollowupsToGoogleTasks(ledger, asOf, {hideAmounts: true}, AbortSignal.timeout(45_000));
            setNotificationMessage(`Synced ${res.created} new, ${res.updated} updated follow-up tasks to Google Tasks (${res.email || "Google"}).`);
          } catch (error) {
            setNotificationMessage(error instanceof Error ? error.message : "Google Tasks sync failed.");
          } finally {setSecurityBusy(false);}
        }}><Icon name="check" /><span>Sync Google Tasks</span></button>}
        <button disabled={busy || !cfg.notifications} onClick={() => save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), notifications: false}}}))}><Icon name="eyeOff" /><span>Pause system reminders</span></button></div>
      {notificationMessage && <p className="muted">{notificationMessage}</p>}
      <WebPushReminderControls ledger={ledger} asOf={asOf} busy={busy} save={save} />
    </Panel>}
    {section === "tools" && <><Panel title="Categories & quick entry" subtitle="Organize spending groups and 1-click entry templates." action={<div className="button-row"><button onClick={() => setCategory(true)}><Icon name="plus" /><span>Add / merge category</span></button><button className="primary" onClick={() => setTemplate(true)}><Icon name="plus" /><span>Add template</span></button></div>}>
      <div className="atlas-cat-pills" aria-label="Expense categories">{ledger.categories.expense.map((c, idx) => <span className="atlas-cat-pill" data-tone={catTones[idx % catTones.length]} key={c}>{c}</span>)}</div>
      <Table headers={["Quick entry template", "Category", "Amount", ""]}>{rows(cfg.merchantTemplates).map(item =>
        <tr key={field(item, "id")}><td>{field(item, "name")}</td><td>{field(item, "category")}</td><td className="number">{money(minor(Number(item.amount) || 0))}</td>
          <td><button disabled={busy} onClick={() => save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s),
            merchantTemplates: rows(settingsV6(s).merchantTemplates).filter(t => t.id !== item.id)}}}))}><Icon name="trash" /><span>Remove template</span></button></td></tr>)}</Table>
    </Panel><Panel title="Recorded bills" subtitle="Match existing transactions to recurring bills in your ledger.">
      <button disabled={busy} onClick={() => save(s => matchRecordedBills(s, asOf))}><Icon name="check" /><span>Match recorded bills</span></button>
    </Panel></>}
    {section === "preferences" && <details className="settings-disclosure atlas-advanced"><summary>Customize navigation and dashboard <Icon name="down" /></summary>
      <form data-draft="navigation" onChange={event => {event.currentTarget.dataset.dirty = "true";}} key={JSON.stringify([ui.navPlacement, ui.sidebarCollapsed, ui.hiddenTabs, ui.hiddenWidgets])} onSubmit={event => {event.preventDefault();const form = event.currentTarget;const data = new FormData(form);void save(s => ({...s, settings: {...s.settings, uiCustomization: {
        ...row(s.settings.uiCustomization), navPlacement: value(data, "layout"), sidebarCollapsed: data.has("collapseSidebar") || value(data, "layout") === "compact",
        hiddenTabs: views.filter(view => view !== "Overview" && view !== "Data & settings" && view !== "Assistant" && !data.has("view-" + viewIds[view])).map(view => viewIds[view]),
        hiddenWidgets: widgets.filter(widget => !data.has("widget-" + widget.id)).map(widget => widget.id)
      }}})).then(saved => {if (saved) delete form.dataset.dirty;});}}><fieldset disabled={busy}>
        <Select name="layout" label="Desktop navigation position" initial={field(ui, "navPlacement") || "left"} options={layouts} />
        <Check name="collapseSidebar" label="Use a collapsed desktop sidebar" initial={ui.sidebarCollapsed === true || ui.navPlacement === "compact" && ui.sidebarCollapsed !== false} />
        <details className="settings-disclosure"><summary><span className="atlas-settings-icon" data-tone="sky"><Icon name="layers" /></span><span>Visible sections</span><Icon name="down" className="atlas-disclosure-caret" /></summary><div className="preference-grid">{views.filter(view => !["Overview","Data & settings","Assistant"].includes(view)).map(view =>
          <Check key={view} name={"view-" + viewIds[view]} label={view} initial={!((ui.hiddenTabs as string[] | undefined) ?? []).includes(viewIds[view])} />)}</div></details>
        <details className="settings-disclosure"><summary><span className="atlas-settings-icon" data-tone="emerald"><Icon name="overview" /></span><span>Dashboard cards</span><Icon name="down" className="atlas-disclosure-caret" /></summary><div className="preference-grid">{widgets.map(widget =>
          <Check key={widget.id} name={"widget-" + widget.id} label={widget.name} initial={!((ui.hiddenWidgets as string[] | undefined) ?? []).includes(widget.id)} />)}</div></details>
        <button className="primary" type="submit"><Icon name="check" /><span>Save navigation preferences</span></button>
      </fieldset></form>
      <details className="settings-disclosure"><summary><span className="atlas-settings-icon" data-tone="violet"><Icon name="sliders" /></span><span>Organize sidebar, groups &amp; subtabs</span><Icon name="down" className="atlas-disclosure-caret" /></summary>
        <div className="stack atlas-nav-organizer">
          <div className="atlas-nav-group-names">
            {navGroups.map(group => <label key={group.id}><span>{group.label} label</span>
              <input defaultValue={groupDisplayName(ledger, group.id)} maxLength={40} onBlur={e => {
                const nextName = e.currentTarget.value.trim();
                void save(s => ({
                  ...s, settings: {...s.settings, uiCustomization: {...row(s.settings.uiCustomization),
                    groupNames: {...row(row(s.settings.uiCustomization).groupNames), [group.id]: nextName || group.label}}}
                }));
              }} /></label>)}
          </div>
          <div className="atlas-organizer-rows">
            {order.filter(id => id !== "overview" && id !== "settings" && id !== "assistant").map((id, idx, list) => {
              const itemView = views.find(v => viewIds[v] === id) as View | undefined;
              if (!itemView) return null;
              const customSidebar = field(row(ui.sidebarSections), id);
              const sidebarVal = customSidebar || defaultSidebarSection(itemView);
              const customSubtab = field(row(ui.subtabGroups), id);
              const subtabVal = customSubtab || defaultSubtabGroup(itemView);
              const moveItem = (delta: number) => {
                const swapId = list[idx + delta];
                if (!swapId) return;
                void save(s => {
                  const nextOrder = [...order];
                  const a = nextOrder.indexOf(id), b = nextOrder.indexOf(swapId);
                  if (a < 0 || b < 0) return s;
                  [nextOrder[a], nextOrder[b]] = [nextOrder[b], nextOrder[a]];
                  return {...s, settings: {...s.settings, uiCustomization: {...row(s.settings.uiCustomization), tabOrder: nextOrder}}};
                });
              };
              return <div className="atlas-organizer-row" key={id}>
                <div className="atlas-organizer-name">
                  <span className="atlas-settings-icon" data-tone={viewTones[itemView]}><Icon name={viewIcons[itemView]} /></span>
                  <strong>{itemView}</strong>
                </div>
                <select aria-label={`${itemView} sidebar section`} disabled={busy} value={sidebarVal} onChange={e => {
                  const nextSection = e.target.value;
                  void save(s => {
                    const prevHidden = (row(s.settings.uiCustomization).hiddenTabs as string[] | undefined) ?? [];
                    const nextHidden = nextSection === "hidden" ? [...new Set([...prevHidden, id])] : prevHidden.filter(x => x !== id);
                    return {
                      ...s, settings: {...s.settings, uiCustomization: {...row(s.settings.uiCustomization),
                        hiddenTabs: nextHidden,
                        sidebarSections: {...row(row(s.settings.uiCustomization).sidebarSections), [id]: nextSection}}}
                    };
                  });
                }}>
                  <option value="primary">Top-level pinned</option>
                  {navGroups.map(g => <option key={g.id} value={g.id}>Group: {groupDisplayName(ledger, g.id)}</option>)}
                  <option value="hidden">Hidden</option>
                </select>
                <select aria-label={`${itemView} subtabs`} disabled={busy} value={subtabVal} onChange={e => {
                  const nextSub = e.target.value;
                  void save(s => ({
                    ...s, settings: {...s.settings, uiCustomization: {...row(s.settings.uiCustomization),
                      subtabGroups: {...row(row(s.settings.uiCustomization).subtabGroups), [id]: nextSub}}}
                  }));
                }}>
                  <option value="standalone">Standalone (1 tab)</option>
                  {navGroups.map(g => <option key={g.id} value={g.id}>Subtabs: {groupDisplayName(ledger, g.id)}</option>)}
                </select>
                <div className="button-row">
                  <button type="button" disabled={busy || idx === 0} onClick={() => moveItem(-1)} aria-label={`Move ${itemView} up`}><Icon name="up" /></button>
                  <button type="button" disabled={busy || idx + 1 === list.length} onClick={() => moveItem(1)} aria-label={`Move ${itemView} down`}><Icon name="down" /></button>
                </div>
              </div>;
            })}
          </div>
          <div className="button-row">
            <button type="button" disabled={busy} onClick={() => void save(s => {
              const cur = {...row(s.settings.uiCustomization)};
              delete cur.sidebarSections;
              delete cur.subtabGroups;
              delete cur.groupNames;
              delete cur.tabOrder;
              delete cur.hiddenTabs;
              return {...s, settings: {...s.settings, uiCustomization: cur}};
            })}><Icon name="refresh" /><span>Reset navigation defaults</span></button>
          </div>
        </div>
      </details>
    </details>}
    {category && <Editor title="Add or merge category" {...props} close={() => setCategory(false)} onSave={data => save(s => {
      const kind = value(data, "kind") as "expense" | "income", name = value(data, "name"), old = value(data, "old");
      if (!name || name.length > 80 || ["__proto__", "constructor", "prototype"].includes(name.toLowerCase())) throw new Error("Enter a valid category name.");
      if (old === name) return s;
      if (old && !s.categories[kind].includes(old)) throw Error("Choose a category from the selected group.");
      if (old && !window.confirm("Move all " + old + " entries and budget allocations to " + name + "?")) throw Error("No categories changed.");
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
    {securityModal === "pin" && <Editor title={pinStatus ? "Change quick PIN" : "Set quick PIN"} {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Save quick PIN" onSave={async data => {
        const pin = String(data.get("pin") ?? "").trim();
        const confirmPin = String(data.get("confirmPin") ?? "").trim();
        if (!/^\d{4,8}$/.test(pin) || pin !== confirmPin) throw new Error("Enter matching 4 to 8 digit numeric PINs.");
        setSecurityBusy(true);setSecurityError("");
        try {
          const result = await enrollPinSlot(envelope, String(data.get("passphrase") ?? ""), pin);
          setPinStatus(result);
          setSecurityNotice("Quick PIN saved on this device. 5 wrong guesses will wipe the PIN.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Verify your passphrase and choose a 4 to 8 digit numeric PIN for quick unlock on this device.</p>
      <Input name="passphrase" label="Current vault passphrase" type="password" maxLength={128} />
      <label>Quick PIN (4–8 digits)<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
      <label>Confirm PIN<input name="confirmPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
      {securityError && <p className="error" role="alert">{securityError}</p>}
    </Editor>}
    {securityModal === "passkey" && <Editor title="Enroll biometric passkey" {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Enroll passkey" onSave={async data => {
        setSecurityBusy(true);setSecurityError("");
        try {
          const label = String(data.get("label") ?? "").trim() || "Device biometric passkey";
          await enrollPasskey(envelope, String(data.get("passphrase") ?? ""), "Finance Atlas Vault", label);
          setPasskeySlots(await getEnrolledPasskeys(base64(envelope.salt)));
          setSecurityNotice("Biometric passkey registered for fast unlock & recovery on this device.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Verify your current vault passphrase to bind a device biometric passkey (Touch ID, Face ID, or Windows Hello). Your passphrase stays on-device.</p>
      <Input name="label" label="Device / passkey name" initial={passkeySlots.length ? `Passkey ${passkeySlots.length + 1}` : "Windows Hello / Biometrics"} maxLength={60} />
      <Input name="passphrase" label="Current vault passphrase" type="password" maxLength={128} />
      {securityError && <p className="error" role="alert">{securityError}</p>}
    </Editor>}
    {securityModal === "cloudRecovery" && <Editor title="Set up cloud recovery" {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Save cloud recovery" onSave={async data => {
        const pin = String(data.get("recoveryPin") ?? "").trim();
        const confirmPin = String(data.get("confirmRecoveryPin") ?? "").trim();
        if (!/^\d{4,8}$/.test(pin) || pin !== confirmPin) throw new Error("Enter matching 4 to 8 digit recovery PINs.");
        setSecurityBusy(true);setSecurityError("");
        try {
          const share = await createRecoveryShare(envelope, String(data.get("passphrase") ?? ""), pin);
          await saveCloudRecoverySlot(share, AbortSignal.timeout(25_000));
          setCloudRecovery({salt: share.salt, createdAt: share.createdAt, attemptsRemaining: 5});
          setSecurityNotice("Cloud recovery slot saved. Google sign-in + this PIN can now reset your passphrase on any device.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Wraps your vault key with a server-held secret plus a 4–8 digit Recovery PIN you memorize. Google alone cannot decrypt your vault, and 5 failed claims delete the slot.</p>
      <Input name="passphrase" label="Current vault passphrase" type="password" maxLength={128} />
      <label>Recovery PIN (4–8 digits)<input name="recoveryPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
      <label>Confirm recovery PIN<input name="confirmRecoveryPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
      {securityError && <p className="error" role="alert">{securityError}</p>}
    </Editor>}
    {securityModal === "appsScript" && <Editor title="Set up Email OTP recovery (Apps Script)" {...props} busy={busy || securityBusy}
      close={() => {if (!securityBusy) setSecurityModal(null);}} submit="Save Email OTP recovery" onSave={async data => {
        const scriptUrl = String(data.get("scriptUrl") ?? "").trim();
        const email = String(data.get("email") ?? "").trim();
        const pin = String(data.get("recoveryPin") ?? "").trim();
        const confirmPin = String(data.get("confirmRecoveryPin") ?? "").trim();
        if (!/^\d{4,8}$/.test(pin) || pin !== confirmPin) throw new Error("Enter matching 4 to 8 digit recovery PINs.");
        setSecurityBusy(true);setSecurityError("");
        try {
          const share = await createRecoveryShare(envelope, String(data.get("passphrase") ?? ""), pin);
          const {maskedEmail} = await enrollAppsScriptRecovery(scriptUrl, email, share);
          setAppsScriptCfg({scriptUrl, emailHint: maskedEmail, scope: share.salt, createdAt: share.createdAt});
          setSecurityNotice(`Email OTP recovery linked to ${maskedEmail}.`);
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Deploy a personal Google Apps Script Web App to email 6-digit recovery codes. Your Recovery PIN ensures even someone with email access cannot decrypt your vault alone.</p>
      <details className="settings-disclosure">
        <summary>Apps Script setup guide &amp; Code.gs <Icon name="down" /></summary>
        <p className="muted">1. Open script.google.com → New project → paste <code>Code.gs</code>.<br />2. Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).<br />3. Copy the <code>/exec</code> URL below.</p>
        <div className="button-row">
          <button type="button" onClick={() => {
            if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(appsScriptOtpTemplate).then(() => {
                setCopiedScript(true);window.setTimeout(() => setCopiedScript(false), 2000);
              }).catch(() => {});
            }
          }}><Icon name={copiedScript ? "check" : "copy"} /><span>{copiedScript ? "Copied Code.gs" : "Copy Code.gs"}</span></button>
          <button type="button" onClick={() => download("Finance_Atlas_OTP_Recovery_Code.gs", appsScriptOtpTemplate)}>
            <Icon name="download" /><span>Download Code.gs</span>
          </button>
        </div>
        <pre className="atlas-script-code">{appsScriptOtpTemplate}</pre>
      </details>
      <label>Apps Script Web App URL<input name="scriptUrl" type="url" required defaultValue={appsScriptCfg?.scriptUrl ?? ""} placeholder="https://script.google.com/macros/s/.../exec" /></label>
      <label>Recovery email address<input name="email" type="email" required placeholder="you@gmail.com" /></label>
      <label>Recovery PIN (4–8 digits)<input name="recoveryPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
      <label>Confirm recovery PIN<input name="confirmRecoveryPin" type="password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required autoComplete="off" /></label>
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
          setSecurityNotice("Recovery key created. Copy or download it now.");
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
      close={() => {if (!securityBusy) {setRekeyDraft(""); setSecurityModal(null);}}} submit="Change passphrase" onSave={async data => {
        const currentPass = String(data.get("currentPassphrase") ?? "");
        const nextPass = String(data.get("nextPassphrase") ?? "");
        const confirmPass = String(data.get("confirmPassphrase") ?? "");
        if (nextPass.length < 12 || nextPass !== confirmPass) {
          throw new Error("Choose a new passphrase of at least 12 characters and confirm it.");
        }
        setSecurityBusy(true);
        try {
          await rekeyPassphrase(currentPass, nextPass, useRecovery);
          setRekeyDraft("");
          setPasskeySlots([]);
          setPinStatus(null);
          setRecoveryCreatedAt(null);
          setCloudRecovery(null);
          setAppsScriptCfg(null);
          setGeneratedRecoveryKey("");
          setSecurityNotice("Passphrase changed and local records re-encrypted. Re-enroll PIN, passkey, or recovery methods if used.");
          setSecurityModal(null);
          return true;
        } finally {
          setSecurityBusy(false);
        }
      }}>
      <p>Re-encrypts your ledger and local documents with a fresh salt. Existing passkeys and recovery kits on this device will need to be re-created afterward.</p>
      {recoveryCreatedAt && <label className="checkbox"><input type="checkbox" checked={useRecovery} onChange={e => setUseRecovery(e.target.checked)} />Use recovery key instead</label>}
      <Input key={String(useRecovery)} name="currentPassphrase" label={useRecovery ? "Recovery key" : "Current passphrase"} type="password" maxLength={128} />
      <div className="atlas-rekey-field">
        <label>New passphrase
          <input name="nextPassphrase" type={showNew ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} required value={rekeyDraft}
            onChange={e => setRekeyDraft(e.target.value)} placeholder="At least 12 characters" />
        </label>
        <button type="button" onClick={() => {setShowNew(false);setRekeyDraft(generateStrongPassphrase());}}><Icon name="key" /><span>Generate strong</span></button>
      </div>
      <button type="button" onClick={() => setShowNew(!showNew)}>{showNew ? "Hide" : "Show"} new passphrase</button>
      <Input name="confirmPassphrase" label="Confirm new passphrase" type="password" maxLength={128} />
    </Editor>}
  </>;
}

function WebPushReminderControls({ledger, asOf, busy, save}: {
  ledger: Ledger;
  asOf: string;
  busy: boolean;
  save: FeatureProps["save"];
}) {
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState("");
  const [pushError, setPushError] = useState("");
  const [remoteStatus, setRemoteStatus] = useState<PushStatusResponse | null>(null);

  const daily = settingsV6(ledger);
  const webPushOptIn = daily.webPush === true;
  const hideAmounts = daily.hideIcsAmounts === true;
  const schedules = useMemo(() => collectPushReminderSchedules(ledger, asOf, {hideAmounts}), [ledger, asOf, hideAmounts]);
  const dueNow = useMemo(() => selectDuePushSchedules(schedules, asOf), [schedules, asOf]);

  useEffect(() => {
    let active = true;
    if (!cloudConfigured || !cloudConnected()) {setRemoteStatus(null);return;}
    void readRemotePushStatus(AbortSignal.timeout(10_000)).then(status => {
      if (active) setRemoteStatus(status);
    }).catch(() => {});
    return () => {active = false;};
  }, [ledger.revision]);

  const refreshStatus = async () => {
    if (!cloudConfigured || !cloudConnected()) return;
    const status = await readRemotePushStatus(AbortSignal.timeout(10_000)).catch(() => null);
    if (status) setRemoteStatus(status);
  };

  return <div className="stack section-gap">
    <hr />
    <div>
      <strong>Web Push (FCM) &amp; Multi-Device Reminders</strong>
      <p className="muted">
        {dueNow.length} due or upcoming alert(s) out of {schedules.length} 30-day reminder schedule(s).
        {remoteStatus ? ` Remote devices registered: ${remoteStatus.registeredDevices} · synced schedules: ${remoteStatus.schedulesCount}.` : ""}
      </p>
      {!webPushVapidKey && cloudConfigured && <p className="muted">
        Browser system notifications work while Finance Atlas is open. Add `NEXT_PUBLIC_FIREBASE_VAPID_KEY` at build time to enable background FCM Web Push delivery across closed tabs.
      </p>}
    </div>
    <label className="checkbox">
      <input
        type="checkbox"
        checked={hideAmounts}
        disabled={busy || pushBusy}
        onChange={e => void save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), hideIcsAmounts: e.target.checked}}}))}
      />
      <span>Mask ₹ amounts in push reminders &amp; .ics exports</span>
    </label>
    <div className="button-row">
      <button type="button" className="primary" disabled={busy || pushBusy} onClick={async () => {
        setPushBusy(true);setPushMessage("");setPushError("");
        try {
          const result = await enableWebPushNotifications(ledger, asOf, AbortSignal.timeout(20_000));
          await save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), notifications: true, webPush: true}}}));
          await refreshStatus();
          setPushMessage(result.mode === "fcm"
            ? `Web Push active (${result.registeredDevices} device(s), ${result.schedulesCount} reminder schedules synced).`
            : `Browser notifications enabled${result.schedulesCount ? ` and ${result.schedulesCount} schedules synced to Cloud` : ""}.`);
        } catch (err) {
          setPushError(err instanceof Error ? err.message : "Could not enable Web Push notifications.");
        } finally {setPushBusy(false);}
      }}>
        <Icon name="bell" /><span>{pushBusy ? "Updating…" : webPushOptIn ? "Refresh Web Push" : "Enable Web Push"}</span>
      </button>
      {cloudConfigured && cloudConnected() && <>
        <button type="button" disabled={busy || pushBusy} onClick={async () => {
          setPushBusy(true);setPushMessage("");setPushError("");
          try {
            const res = await syncRemotePushSchedules(ledger, asOf, AbortSignal.timeout(15_000));
            await refreshStatus();
            setPushMessage(`Synced ${res.schedulesCount} minimal reminder schedule(s) without raw ledger data.`);
          } catch (err) {
            setPushError(err instanceof Error ? err.message : "Could not sync reminder schedules.");
          } finally {setPushBusy(false);}
        }}>
          <Icon name="refresh" /><span>Sync schedules</span>
        </button>
        <button type="button" disabled={busy || pushBusy} onClick={async () => {
          setPushBusy(true);setPushMessage("");setPushError("");
          try {
            const res = await dispatchWebPushReminders({test: true}, AbortSignal.timeout(15_000));
            if (res.skippedReason === "no_registered_devices" && typeof Notification !== "undefined" && Notification.permission === "granted") {
              new Notification("Finance Atlas · Browser reminder active", {
                body: `${dueNow.length} due/upcoming reminder(s) tracked on this device.`,
                tag: "finance-atlas-test-local",
              });
              setPushMessage("Displayed local browser test notification (register FCM VAPID key for background multi-device push).");
            } else if (res.skippedReason) {
              setPushMessage(`Push dispatch skipped (${res.skippedReason}).`);
            } else {
              setPushMessage(`Dispatched test push to ${res.sent} registered device(s).`);
            }
          } catch (err) {
            setPushError(err instanceof Error ? err.message : "Could not send test push.");
          } finally {setPushBusy(false);}
        }}>
          <Icon name="send" /><span>Test notification</span>
        </button>
        <button type="button" disabled={busy || pushBusy} onClick={async () => {
          setPushBusy(true);setPushMessage("");setPushError("");
          try {
            const res = await dispatchWebPushReminders({asOf}, AbortSignal.timeout(15_000));
            if (res.skippedReason === "nothing_due") setPushMessage("No reminders match today's due or offset window.");
            else if (res.skippedReason) setPushMessage(`Due dispatch skipped (${res.skippedReason}). ${dueNow.length} local reminder(s) ready in Atlas Brief.`);
            else setPushMessage(`Dispatched push alert for ${res.dueCount} due reminder(s) to ${res.sent} device(s).`);
          } catch (err) {
            setPushError(err instanceof Error ? err.message : "Could not dispatch due reminders.");
          } finally {setPushBusy(false);}
        }}>
          <Icon name="schedule" /><span>Dispatch due now</span>
        </button>
      </>}
      {webPushOptIn && <button type="button" disabled={busy || pushBusy} onClick={async () => {
        setPushBusy(true);setPushMessage("");setPushError("");
        try {
          await disableWebPushNotifications(AbortSignal.timeout(10_000));
          await save(s => ({...s, settings: {...s.settings, dailyV6: {...settingsV6(s), webPush: false}}}));
          await refreshStatus();
          setPushMessage("Removed Web Push device registration.");
        } catch (err) {
          setPushError(err instanceof Error ? err.message : "Could not disable Web Push.");
        } finally {setPushBusy(false);}
      }}>
        <Icon name="eyeOff" /><span>Disable Web Push</span>
      </button>}
    </div>
    {pushMessage && <p role="status" className="notice">{pushMessage}</p>}
    {pushError && <p role="alert" className="error">{pushError}</p>}
  </div>;
}
