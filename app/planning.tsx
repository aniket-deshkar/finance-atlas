"use client";

import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { DisclosureDrawer } from "./motion-primitives";
import { SlidingTabs, StatusBadge } from "./components-21st";
import { addEntry, dayShift, displayPeriod, field, hasReversal, minor, money, monthLabel, monthShift, onDay, reportPeriod, row, rows, type Ledger, type Row } from "../lib/ledger";
import {vehicleReminders} from "../lib/assets";
import {
  billKinds, billRows, budgetLimit, cardCycle, cashMetrics, categoryActual, frequencies, loans,
  migrateLegacyBills, netPosition, periodActivity, personal, receivables, recordRecovery, recordSalary, salaryDate, salaryFunding, salaryReceipt,
  removeUnusedLoan, reverseEntry, saveBudget, schedule, sum, upsertLoan, upsertService, type Bill, type Loan, type Obligation
} from "../lib/finance";
import { accountName, amount, Check, dateText, Editor, Input, Panel, PaymentEditor, Select, Stats, Table, value, type FeatureProps } from "./feature-ui";
import {buildCalendarIcs, buildUpiIntentUri, defaultUpiVpa} from "../lib/ics";
import {googleWorkspaceAvailable, syncFollowupsToGoogleTasks, syncLedgerToGoogleCalendar} from "../lib/google-workspace";
import {deriveBudgetPlan, evaluateScenario, expiryRadar, safeToSpendSummary, sinkingFundMonthly, subscriptionInsights, variableIncomeSummary, weeklyRecapSummary, type ScenarioInput} from "../lib/intelligence";
import {download} from "../lib/files";
import { InstitutionMark } from "./accounts";
import { AtlasEditionsLogo } from "./editions-scene";
import { institutionFor } from "../lib/brands";
import { Icon } from "./icons";

function billItem(bill: Bill): Obligation {
  return {id: bill.key, date: bill.date, name: field(bill.plan, "name"), amount: bill.amount, impact: bill.credit ? "card" : "out",
    accountId: bill.accountId, kind: billKinds[field(bill.plan, "kind")] || "Recurring bill", bill, pending: bill.pending};
}
function emiItem(item: ReturnType<typeof schedule>[number]): Obligation {
  return {id: item.loan.id + "|" + item.number, date: item.date, name: item.loan.title + " · #" + item.number, amount: item.amount,
    kind: "EMI", impact: item.loan.kind === "credit" ? "card" : "out", accountId: item.loan.kind === "credit" ? item.loan.cardId : item.loan.bankId, installment: item};
}

export function BillsView(props: FeatureProps) {
  const {ledger, month, asOf, save, busy} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [editing, setEditing] = useState<{plan: Row; legacy: boolean} | null>(null);
  const [payment, setPayment] = useState<Obligation | null>(null);
  const [reversal, setReversal] = useState("");
  const [migration, setMigration] = useState(false);
  const [sectionTab, setSectionTab] = useState<"schedule" | "subscriptions" | "expiry">("schedule");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState(""), [status, setStatus] = useState(""), [account, setAccount] = useState(""), [search, setSearch] = useState("");
  const period = reportPeriod(ledger, month);
  const plans = [...rows(ledger.settings.servicePlans).map(plan => ({plan, legacy: false})), ...rows(ledger.settings.billRules).map(plan => ({plan, legacy: true}))];
  const subs = subscriptionInsights(ledger, asOf);
  const expiring = expiryRadar(ledger, asOf, 60);
  const fallbackVpa = defaultUpiVpa(ledger);
  const match = (p: Row) => (!filter || p.kind === filter) && (!account || p.accountId === account) && field(p, "name").toLowerCase().includes(search.toLowerCase());
  const bills = billRows(ledger, period.start, period.end, asOf).filter(bill => match(bill.plan) &&
    (!status || (bill.paid ? "paid" : bill.pending ? "pending" : bill.date < asOf ? "overdue" : "upcoming") === status));
  const filteredPlans = plans.filter(({plan}) => match(plan));
  const legacyServicePayments = rows(ledger.settings.servicePayments).filter(p => plans.some(({plan}) => plan.id === p.serviceId && match(plan)));
  const directBillPayments = ledger.transactions.filter(t => t.billId && !rows(ledger.settings.servicePayments).some(p => p.transactionId === t.id) && plans.some(({plan}) => plan.id === t.billId && match(plan)));
  const hasHistory = legacyServicePayments.length > 0 || directBillPayments.length > 0;
  const filtersActive = Boolean(filter || status || account || search);
  return <div className="stack">
    <Stats items={[["Scheduled this period", sum(bills.map(b => b.amount))], ["Paid / charged", sum(bills.filter(b => b.paid).map(b => b.amount))],
      ["Still to record", sum(bills.filter(b => !b.paid).map(b => b.amount)), "Card charges follow their billing cycle"]]} />
    <div className="atlas-explore-toolbar">
      <SlidingTabs
        variant="neutral"
        label="Bills and subscriptions view"
        value={sectionTab}
        reduced={reduced}
        onChange={setSectionTab}
        items={[
          {id: "schedule", label: "Bills & plans", icon: "schedule"},
          {id: "subscriptions", label: "Subscriptions & UPI", icon: "card", count: subs.length},
          {id: "expiry", label: "Expiry radar (60d)", icon: "bell", count: expiring.length}
        ]}
      />
    </div>
    {sectionTab === "subscriptions" && <Panel title="Subscription manager & UPI AutoPay" subtitle="Tracks next charges, price increases, unused plans and e-mandate status">
      {subs.length ? <Table headers={["Service", "Account", "Charge", "Price change", "Mandate", "Next date", ""]}>
        {subs.map(item => {
          const upi = buildUpiIntentUri({pa: item.upiVpa || fallbackVpa, pn: item.name, am: item.amount, tn: item.name});
          return <tr key={item.id}>
            <td><strong>{item.name}</strong><small>{item.frequency}{item.unused ? " · Unused >50d" : ""}</small></td>
            <td>{accountName(ledger, item.accountId)}</td>
            <td className="number">{money(item.amount)}</td>
            <td>{item.priceDelta > 0
              ? <StatusBadge tone="warning" dot>{money(item.previousAmount!)} → {money(item.amount)}</StatusBadge>
              : <StatusBadge tone="success">Steady</StatusBadge>}</td>
            <td><StatusBadge tone={item.mandateStatus === "expired" || item.mandateStatus === "mismatch" ? "warning" : item.mandateStatus === "active" ? "info" : "neutral"} dot>
              {item.mandateStatus === "none" ? "Manual" : item.mandateStatus === "expired" ? "Mandate expired" : item.mandateStatus === "mismatch" ? "Unlinked debit" : "AutoPay"}
            </StatusBadge></td>
            <td>{dateText(item.nextDate)}</td>
            <td><div className="button-row">
              {upi && <a className="atlas-upi-link" href={upi}>Pay via UPI</a>}
            </div></td>
          </tr>;
        })}
      </Table> : <p className="empty-copy">Add recurring subscriptions or bills to monitor price hikes and UPI mandates.</p>}
    </Panel>}
    {sectionTab === "expiry" && <Panel title="Expiry radar · Next 60 days" subtitle="Policies, UPI mandates and vehicle renewals approaching expiry"
      action={<button type="button" onClick={() => download("Finance_Atlas_Expiries_" + asOf + ".ics", buildCalendarIcs(ledger, asOf))}><Icon name="download" /><span>Export .ics</span></button>}>
      {expiring.length ? <Table headers={["Item", "Category", "Expires on", "Days left", ""]}>
        {expiring.map(exp => <tr key={exp.id}><td><strong>{exp.title}</strong></td><td>{exp.source}</td><td>{dateText(exp.date)}</td>
          <td><StatusBadge tone={exp.daysLeft <= 14 ? "warning" : "info"} dot>{exp.daysLeft <= 0 ? "Due now" : `${exp.daysLeft}d left`}</StatusBadge></td>
          <td><button type="button" onClick={() => setEditing({plan: {name: exp.title, kind: exp.source === "insurance" ? "insurance" : "utility", dueDate: exp.date, amount: exp.amount ? exp.amount / 100 : ""}, legacy: false})}>
            <Icon name="plus" /><span>Create renewal bill</span></button></td></tr>)}
      </Table> : <p className="empty-copy">No policies, vehicle documents or mandates expiring in the next 60 days.</p>}
    </Panel>}
    {sectionTab === "schedule" && <>
    <Panel title="Bills & policies" action={<button className="primary" aria-label="+ Add bill or policy" onClick={() => setEditing({plan: {}, legacy: false})}><Icon name="plus" /><span>Add bill or policy</span></button>}>
      <div className="atlas-explore-toolbar">
        <SlidingTabs
          variant="capsule"
          label="Filter bills by status"
          value={status}
          reduced={reduced}
          onChange={setStatus}
          items={[{id: "", label: "All", icon: "layers"}, {id: "upcoming", label: "Upcoming", icon: "clock"}, {id: "overdue", label: "Overdue", icon: "bell"}, {id: "paid", label: "Paid", icon: "check"}]}
        />
        <div className="button-row">
          <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)}>
            <Icon name="filter" /><span>{filtersOpen ? "Hide filters" : filtersActive ? "Filters · Active" : "Filter & search"}</span>
          </button>
        </div>
      </div>
      <DisclosureDrawer open={filtersOpen} reduced={reduced}>
        <div className="filter-row"><label htmlFor="bills-search">Search<input id="bills-search" name="billsSearch" value={search} onChange={e => setSearch(e.target.value)} placeholder="Bill or provider" /></label>
          <label htmlFor="bills-type">Type<select id="bills-type" name="billsType" value={filter} onChange={e => setFilter(e.target.value)}><option value="">All types</option>{Object.entries(billKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label htmlFor="bills-status">Status<select id="bills-status" name="billsStatus" value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{["paid", "pending", "overdue", "upcoming"].map(id => <option key={id}>{id}</option>)}</select></label>
          <label htmlFor="bills-account">Account<select id="bills-account" name="billsAccount" value={account} onChange={e => setAccount(e.target.value)}><option value="">All accounts</option>{ledger.accounts.map(a => <option value={a.id} key={a.id}>{a.name}</option>)}</select></label>
        </div>
      </DisclosureDrawer>
      {bills.length ? <Table headers={["Due / charge date", "Bill", "Account", "Amount", "Status", ""]}>
        {bills.map(bill => <tr key={bill.key}><td>{dateText(bill.date)}</td><td><strong>{field(bill.plan, "name")}</strong><small>{billKinds[field(bill.plan, "kind")] || "Bill"}</small></td>
          <td>{accountName(ledger, bill.accountId)}{bill.credit && <small>Card payment due {dateText(cardCycle(ledger, ledger.accounts.find(a => a.id === bill.accountId)!, bill.transaction?.date || bill.date).due)}</small>}</td>
          <td>{money(bill.amount)}</td><td><StatusBadge dot tone={bill.paid ? "success" : bill.pending ? "warning" : bill.date < asOf ? "critical" : "info"}>{bill.paid ? bill.credit ? "Charged to card" : "Paid" : bill.pending ? "Pending settlement" : bill.date < asOf ? "Overdue" : "Upcoming"}</StatusBadge></td>
          <td>{!bill.paid && !bill.transaction && <div className="button-row"><button disabled={busy} onClick={() => setPayment(billItem(bill))}>{bill.pending ? "Settle" : bill.credit ? "Post charge" : "Record payment"}</button>
            {(() => {
              const upi = buildUpiIntentUri({pa: field(bill.plan, "upiVpa") || fallbackVpa, pn: field(bill.plan, "name"), am: bill.amount, tn: field(bill.plan, "name")});
              return upi ? <a className="atlas-upi-link" href={upi}>UPI Pay</a> : null;
            })()}</div>}</td></tr>)}
      </Table> : <div className="atlas-explore-empty"><strong>No scheduled bills in this view</strong><p>{filtersActive ? "Adjust your filters or switch status tabs." : "Add a recurring bill or insurance policy to track upcoming due dates."}</p></div>}
    </Panel>
    <Panel title="Recurring plans and policy details">
      {rows(ledger.settings.billRules).length > 0 && <div className="editor-note"><strong>Older monthly plans</strong>
        <p>{rows(ledger.settings.billRules).length} older plan(s) can be converted to the current recurring schedule. Review the migration before saving.</p>
        <button disabled={busy} onClick={() => setMigration(true)}>Review recurring-plan migration</button></div>}
      {filteredPlans.length ? <div className="plan-grid">{filteredPlans.map(({plan, legacy}) => <article key={(legacy ? "legacy:" : "") + plan.id} className="plan-card">
        <div className="panel-head"><h3>{field(plan, "name")}</h3><StatusBadge tone={plan.active === false ? "neutral" : "info"} dot>{plan.active === false ? "Archived" : billKinds[field(plan, "kind")] || "Monthly bill"}</StatusBadge></div>
        <strong>{money(minor(plan.amount))}</strong><p className="muted">{legacy ? "Monthly" : frequencies[field(plan, "frequency")]} · {accountName(ledger, plan.accountId)}</p>
        <p className="muted">{field(plan, "provider")}{plan.autopay ? " · Auto-debit matching enabled" : ""}</p>
        {plan.kind === "insurance" && <dl className="compact-details"><dt>Covered person / asset</dt><dd>{field(plan, "insuredPerson") || "—"}</dd>
          <dt>Coverage</dt><dd>{money(minor(Number(plan.coverageAmount) || 0, 1_000_000_000_000))}</dd><dt>Coverage ends</dt><dd>{field(plan, "policyEndDate") || "Not set"}</dd><dt>Policy reference</dt><dd>{field(plan, "reference") || "—"}</dd></dl>}
        <div className="button-row"><button onClick={() => setEditing({plan, legacy})}><Icon name="edit" /><span>Edit plan</span></button>
          <button disabled={busy} onClick={() => save(s => upsertService(s, {...plan, active: plan.active === false}, legacy, asOf))}><Icon name={plan.active === false ? "refresh" : "trash"} /><span>{plan.active === false ? "Restore" : "Archive"}</span></button></div>
      </article>)}</div> : <p className="empty-copy">No recurring plans or policies recorded yet.</p>}
    </Panel>
    <Panel title="Bill payment history" subtitle="Settled amounts are preserved even when a plan changes or a payment is reversed">
      {hasHistory ? <Table headers={["Bill", "Due cycle", "Original amount", "Cleared on", "Status", ""]}>
        {legacyServicePayments.map(p => {
          const plan = plans.find(({plan}) => plan.id === p.serviceId)?.plan, id = field(p, "transactionId"), reversed = hasReversal(ledger, id, asOf);
          return <tr key={field(p, "id")}><td>{field(plan ?? {}, "name")}</td><td>{field(p, "dueDate")}</td><td>{money(minor(p.amount))}</td>
            <td>{field(p, "completedDate") || "Pending"}</td><td>{reversed ? "Reversed" : p.completedDate ? "Cleared" : "Pending"}</td>
        <td>{p.completedDate && !reversed ? <button onClick={() => setReversal(id)}>Reverse</button> : !p.completedDate ?
          <button disabled={busy} onClick={() => save(s => ({...s, settings: {...s.settings, servicePayments: rows(s.settings.servicePayments).filter(r => r.id !== p.id)}}), true)}>Cancel pending</button> : null}</td></tr>;
        })}
        {directBillPayments.map(t =>
          <tr key={t.id}><td>{field(plans.find(({plan}) => plan.id === t.billId)?.plan ?? {}, "name")}</td><td>{String(t.billMonth)}</td><td>{money(minor(t.amount))}</td>
            <td>{t.date}</td><td>{hasReversal(ledger, t.id, asOf) ? "Reversed" : t.date > asOf ? "Scheduled" : "Cleared"}</td>
            <td>{t.date <= asOf && !hasReversal(ledger, t.id, asOf) && <button onClick={() => setReversal(t.id)}>Reverse</button>}</td></tr>)}
      </Table> : <p className="empty-copy">No bill payments recorded yet.</p>}
    </Panel></>}
    {editing && <BillEditor {...props} plan={editing.plan} legacy={editing.legacy} close={() => setEditing(null)} />}
    {migration && <Editor title="Review recurring-plan migration" {...props} close={() => setMigration(false)} submit="Convert plans"
      onSave={() => save(s => migrateLegacyBills(s, asOf), true)}>
      <p className="editor-note">Convert {rows(ledger.settings.billRules).length} older monthly plan(s) to the current schedule. Existing transactions, original payment amounts and legacy plan fields are retained. An encrypted recovery snapshot is created before saving.</p>
      <p className="editor-note">Review the converted due dates and payment history after migration. Ambiguous records stop the migration without changing the workspace.</p>
    </Editor>}
    {payment && <PaymentEditor {...props} item={payment} close={() => setPayment(null)} />}
    {reversal && <Editor title="Reverse bill payment" {...props} close={() => setReversal("")} onSave={data => save(s => reverseEntry(s, reversal, value(data, "date"), value(data, "reason"), asOf))}>
      <Input name="date" label="Reversed on" type="date" initial={asOf} max={asOf} /><Input name="reason" label="Reason" maxLength={300} /></Editor>}
  </div>;
}

function BillEditor({plan, legacy, close, ...props}: FeatureProps & {plan: Row; legacy: boolean; close: () => void}) {
  const {ledger, asOf, save} = props;
  const [kind, setKind] = useState(field(plan, "kind") || "utility");
  const initialDue = field(plan, "dueDate") || (legacy ? onDay(field(plan, "startMonth"), Number(plan.dueDay)) : asOf);
  return <Editor title={plan.id ? "Edit bill / policy" : "Add bill / policy"} {...props} close={close} onSave={data => save(s => upsertService(s, {
    ...plan, id: field(plan, "id") || crypto.randomUUID(), name: value(data, "name"), kind, provider: value(data, "provider"), reference: value(data, "reference"),
    amount: amount(data, "amount"), category: value(data, "category"), accountId: value(data, "accountId"), frequency: value(data, "frequency"),
    dueDate: value(data, "dueDate"), ...(legacy ? {startMonth: value(data, "dueDate").slice(0, 7),
      dueDay: value(data, "dueDate") === initialDue ? Number(plan.dueDay) : Number(value(data, "dueDate").slice(8))} :
      {recurrenceDay: value(data, "dueDate") === initialDue && Number(plan.recurrenceDay) || Number(value(data, "dueDate").slice(8))}),
    active: data.has("active"), autopay: data.has("autopay"), remindDays: 3,
    upiVpa: value(data, "upiVpa"),
    mandate: data.has("mandate") ? {enabled: true, expiry: value(data, "mandateExpiry")} : undefined,
    ...(kind === "insurance" ? {policyType: value(data, "policyType"), insuredPerson: value(data, "insuredPerson"), coverageAmount: amount(data, "coverage", 1_000_000_000_000),
      policyStartDate: value(data, "coverageStart"), policyEndDate: value(data, "coverageEnd"), policyNotes: value(data, "policyNotes")} : {})
  }, legacy, asOf))}>
    <Input name="name" label="Bill / policy name" initial={field(plan, "name")} maxLength={110} />
    <label>Type<select value={kind} onChange={e => setKind(e.target.value)}>{Object.entries(billKinds).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
    <Input name="amount" label="Amount ₹" initial={Number(plan.amount) || ""} />
    <Select name="category" label="Expense category" initial={field(plan, "category") || (kind === "insurance" ? "Insurance" : kind === "subscription" ? "Subscriptions" : "Utilities")}
      options={ledger.categories.expense.map(c => ({id: c, name: c}))} />
    <Select name="accountId" label="Charged / paid from" initial={field(plan, "accountId")} options={ledger.accounts.map(a => ({id: a.id, name: a.name}))} />
    <Input name="dueDate" label="First due / renewal date" type="date" initial={initialDue} />
    <Select name="frequency" label="Repeat" initial={legacy ? "monthly" : field(plan, "frequency") || "monthly"}
      options={Object.entries(frequencies).filter(([id]) => !legacy || id === "monthly").map(([id, name]) => ({id, name}))} />
    <Input name="provider" label="Provider" initial={field(plan, "provider")} required={false} maxLength={80} />
    <Input name="reference" label="Policy / bill reference" initial={field(plan, "reference")} required={false} maxLength={100} />
    <Input name="upiVpa" label="Payee UPI ID (for quick Pay link)" initial={field(plan, "upiVpa")} required={false} maxLength={100} />
    <Check name="active" label="Active plan" initial={plan.active !== false} />
    <Check name="autopay" label="Match recorded auto-debits automatically" initial={plan.autopay === true} />
    <Check name="mandate" label="Active UPI AutoPay / e-mandate" initial={row(plan.mandate).enabled === true} />
    <Input name="mandateExpiry" label="Mandate expiry date" type="date" initial={field(row(plan.mandate), "expiry")} required={false} />
    {kind === "insurance" && <>
      <Select name="policyType" label="Insurance type" initial={field(plan, "policyType") || "other"} options={["health", "term", "life", "motor", "home", "travel", "other"].map(id => ({id, name: id}))} />
      <Input name="insuredPerson" label="Covered person / asset" initial={field(plan, "insuredPerson")} required={false} maxLength={120} />
      <Input name="coverage" label="Coverage amount ₹" initial={Number(plan.coverageAmount) || 0} />
      <Input name="coverageStart" label="Coverage starts" type="date" initial={field(plan, "policyStartDate")} required={false} />
      <Input name="coverageEnd" label="Coverage ends" type="date" initial={field(plan, "policyEndDate")} required={false} />
      <Input name="policyNotes" label="Policy notes" initial={field(plan, "policyNotes")} required={false} maxLength={800} />
    </>}
    <p className="editor-note">A plan creates reminders. Recorded debits can be matched when account, amount and timing agree uniquely. A cleared payment creates the ledger entry.</p>
  </Editor>;
}

export function EmiView(props: FeatureProps) {
  const {ledger, asOf, month, busy, save} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [editing, setEditing] = useState<Row | null>(null), [open, setOpen] = useState<Loan | null>(null);
  const [payment, setPayment] = useState<Obligation | null>(null), [recovery, setRecovery] = useState<Loan | null>(null), [tab, setTab] = useState<"personal" | "lent">("personal");
  const all = loans(ledger), visible = all.filter(l => personal(l) === (tab === "personal"));
  const metrics = cashMetrics(ledger, month, asOf), received = receivables(ledger, asOf);
  return <div className="stack">
    <Stats items={tab === "personal" ? [["Bank EMIs paid", metrics.bankEmiPaid], ["Card EMIs posted", metrics.cardEmiPosted], ["Card EMI repayments", metrics.cardEmiPaid, "Pro rata from confirmed statement breakdowns"], ["Bank EMIs remaining", metrics.bankEmiExpected], ["Card postings remaining", metrics.cardEmiExpected]] :
      [["Scheduled recoveries remaining", sum(received.map(r => r.remaining))], ["Recovered", sum(received.map(r => r.recovered))], ["Lending plans", String(received.length)]]} />
    <Panel title="EMIs & recoveries" action={<button className="primary" aria-label="+ Add plan" onClick={() => setEditing({category: tab === "personal" ? "Debt" : "Money Given"})}><Icon name="plus" /><span>Add plan</span></button>}>
      <div className="atlas-explore-toolbar">
        <SlidingTabs
          variant="neutral"
          label="Loan plan group"
          value={tab}
          reduced={reduced}
          onChange={setTab}
          items={[{id: "personal", label: "My EMIs", icon: "bank"}, {id: "lent", label: "Money lent & recoveries", icon: "transfer"}]}
        />
      </div>
      <Table headers={["Plan / account", "Installment", "Progress", "Remaining schedule", ""]}>{visible.map(loan => {
        const items = schedule(ledger, loan, asOf), completed = items.filter(i => i.recorded).length, next = items.find(i => !i.recorded);
        return <tr key={loan.id}><td><strong>{loan.title}</strong><small>{accountName(ledger, loan.kind === "credit" ? loan.cardId : loan.bankId)} · {loan.kind === "credit" ? "Your card" : "Bank loan"}</small></td>
          <td>{money(minor(loan.emi))}</td><td>{completed} / {loan.installments}<small>{next ? "Next " + next.date : "All recorded"}</small></td>
          <td>{money(sum(items.filter(i => !i.recorded).map(i => i.amount)))}</td><td><div className="button-row">
            <button onClick={() => setOpen(loan)}><Icon name="calendar" /><span>Schedule</span></button><button onClick={() => setEditing(loan)}><Icon name="edit" /><span>Edit</span></button>
            {loan.previouslyPaid === 0 && !ledger.transactions.some(t => t.loanId === loan.id || t.receivableLoanId === loan.id) &&
              !rows(ledger.settings.statementEmiLinks).some(link => link.loanId === loan.id) &&
              <button disabled={busy} onClick={() => save(s => removeUnusedLoan(s, loan.id), true)}>Remove unused plan</button>}
            {!personal(loan) && <button onClick={() => setRecovery(loan)}>Record recovery</button>}
          </div></td></tr>;
      })}</Table>{!visible.length && <p className="empty-copy">No plans in this group.</p>}
      <p className="muted">Money lent is separate from your own EMIs and debt. Purchases on your card and payments from your bank still affect those accounts.</p>
    </Panel>
    {tab === "lent" && <Panel title="Recovery balances"><Table headers={["Plan", "Expected total", "Recovered", "Remaining"]}>{received.map(r =>
      <tr key={r.loan.id}><td>{r.loan.title}</td><td>{money(r.expected)}</td><td>{money(r.recovered)}</td><td>{money(r.remaining)}</td></tr>)}</Table></Panel>}
    {editing && <Editor title={editing.id ? "Edit EMI plan" : "Add EMI plan"} {...props} close={() => setEditing(null)}
      onSave={data => save(s => upsertLoan(s, {...editing, id: field(editing, "id") || crypto.randomUUID(), title: value(data, "title"), kind: value(data, "kind"),
        emi: amount(data, "emi"), financed: amount(data, "financed"), installments: Number(value(data, "installments")), previouslyPaid: Number(value(data, "paid")),
        firstDue: value(data, "firstDue"), category: value(data, "category"), bankId: value(data, "bankId"), cardId: value(data, "cardId"),
        notes: value(data, "notes"), autopay: data.has("autopay")} as Loan, asOf))}>
      <Input name="title" label="Plan / person / purchase" initial={field(editing, "title")} maxLength={120} />
      <Select name="kind" label="Payment type" initial={field(editing, "kind") || "bank"} options={[{id: "bank", name: "Bank / personal loan"}, {id: "credit", name: "Credit card EMI"}]} />
      <Input name="emi" label="Full installment ₹" initial={Number(editing.emi) || ""} />
      <Input name="financed" label="Financed amount ₹" initial={Number(editing.financed) || 0} />
      <Input name="installments" label="Number of installments" type="number" min={1} max={600} initial={Number(editing.installments) || 12} />
      <Input name="paid" label="Installments included in opening balances" type="number" min={0} max={600} initial={Number(editing.previouslyPaid) || 0} />
      <Input name="firstDue" label="First installment date" type="date" initial={field(editing, "firstDue") || asOf} />
      <Select name="category" label="Category" initial={field(editing, "category") || "Debt"} options={ledger.categories.expense.map(c => ({id: c, name: c}))} />
      <Select name="bankId" label="Bank / card repayment account" required={false} initial={field(editing, "bankId")} options={ledger.accounts.filter(a => a.type !== "credit").map(a => ({id: a.id, name: a.name}))} />
      <Select name="cardId" label="Credit card for card EMIs" required={false} initial={field(editing, "cardId")} options={ledger.accounts.filter(a => a.type === "credit").map(a => ({id: a.id, name: a.name}))} />
      <Input name="notes" label="Notes" initial={field(editing, "notes")} required={false} maxLength={1200} />
      <Check name="autopay" label="Lender auto-debit enabled" initial={editing.autopay === true} />
      <p className="editor-note">For card EMIs, post each installment as a card expense or confirm its statement breakdown. Paying the card bill is a separate bank movement.</p>
    </Editor>}
    {open && <Editor title={open.title + " · schedule"} {...props} close={() => setOpen(null)}><Table headers={["#", "Due", "Amount", "Status", ""]}>
      {schedule(ledger, open, asOf).map(item => <tr key={item.number}><td>{item.number}</td><td>{item.date}</td><td>{money(item.amount)}</td>
        <td>{item.number <= open.previouslyPaid ? "Historical" : item.link ? "Included in statement" : item.recorded ? "Recorded" : item.transaction ? "Scheduled" : "Unrecorded"}</td>
        <td>{!item.recorded && !item.transaction && <button onClick={() => {setOpen(null);setPayment(emiItem(item));}}>Record {open.kind === "credit" ? "charge" : "payment"}</button>}</td></tr>)}
    </Table></Editor>}
    {payment && <PaymentEditor {...props} item={payment} close={() => setPayment(null)} />}
    {recovery && <Editor title={"Recover money · " + recovery.title} {...props} close={() => setRecovery(null)}
      onSave={data => save(s => recordRecovery(s, recovery.id, {date: value(data, "date"), accountId: value(data, "accountId"), amount: amount(data, "amount"), initiatedDate: value(data, "date"), mode: "Other", reference: ""}, asOf))}>
      <Input name="amount" label="Amount received ₹" /><Input name="date" label="Received on" type="date" initial={asOf} max={asOf} />
      <Select name="accountId" label="Received in" options={ledger.accounts.filter(a => a.type !== "credit").map(a => ({id: a.id, name: a.name}))} />
    </Editor>}
  </div>;
}

export function BudgetView({ledger, month, asOf, save, busy, error}: FeatureProps) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [editing, setEditing] = useState(false);
  const [closeWizard, setCloseWizard] = useState(false);
  const [planType, setPlanType] = useState<"expense" | "income">("expense");
  const metrics = cashMetrics(ledger, month, asOf), budget = row(ledger.budgets[month]);
  const previousMonth = monthShift(month, -1);
  const nextMonth = monthShift(month, 1);
  const variableMode = row(ledger.settings.dailyV6).budgetMode === "variable";
  const varSummary = variableIncomeSummary(ledger, month, asOf);
  const closedMonths = rows(row(ledger.settings.dailyV6).closedMonths).map(m => field(m, "month"));
  const isClosed = closedMonths.includes(month);
  const kinds = ["expense", "income"] as const;
  const label = {expense: "Spending", income: "Income"};
  const categories = kinds.flatMap(kind => ledger.categories[kind].map(category => {
    const plan = Number(row(budget[kind])[category]) || 0;
    const actual = categoryActual(ledger, month, kind, category, asOf);
    const limit = kind === "expense" ? budgetLimit(ledger, month, category, asOf) : minor(plan);
    return {kind, category, plan, actual, limit};
  })).filter(item => item.plan || item.actual || item.limit);
  return <div className="stack">
    <Stats items={[["Recorded inflow", metrics.inflow], ["Actual cash outflow", metrics.outflow], ["Projected cash surplus", metrics.projectedCashSurplus, "Through the selected reporting cycle"]]} />
    {variableMode && <Panel title="Variable-income baseline" subtitle="Uses 6-month median income and smooths peak months">
      <div className="atlas-stat-grid">
        <div>6-month median income <strong>{money(varSummary.medianIncome)}</strong></div>
        <div>Suggested smoothing reserve <strong>{money(varSummary.smoothingSuggested)}</strong></div>
        <div>Expense runway buffer <strong>{varSummary.bufferMonths} months</strong></div>
      </div>
    </Panel>}
    <details className="settings-disclosure atlas-tools"><summary>Expected outflow and EMI details <Icon name="down" /></summary>
    <Stats items={[["Expected cash outflow", metrics.expectedOutflow], ["Bank EMIs paid", metrics.bankEmiPaid], ["Bank EMIs remaining", metrics.bankEmiExpected], ["Card EMIs posted", metrics.cardEmiPosted], ["Card EMI repayments", metrics.cardEmiPaid, "Based on confirmed statement portions"], ["Card postings remaining", metrics.cardEmiExpected]]} /></details>
    <Panel title="Monthly category plan" action={<div className="button-row">
      <StatusBadge tone={isClosed ? "success" : "neutral"} dot>{isClosed ? "Month closed ✓" : "Open"}</StatusBadge>
      <button type="button" disabled={busy} onClick={() => setCloseWizard(true)}><Icon name="check" /><span>Month-end close</span></button>
      {Object.hasOwn(ledger.budgets, previousMonth) && <button disabled={busy} onClick={() => {
        if (Object.hasOwn(ledger.budgets, month) && !window.confirm("Replace the " + monthLabel(month) + " budget with the plan from " + monthLabel(previousMonth) + "?")) return;
        void save(s => saveBudget(s, month, structuredClone(row(s.budgets[previousMonth])), asOf), true);
      }}><Icon name="copy" /><span>Copy previous period</span></button>}
      <button className="primary" disabled={busy} onClick={() => {setPlanType("expense");setEditing(true);}}><Icon name="edit" /><span>Edit budget</span></button></div>}>
      {categories.length ? <Table headers={["Category", "Planned", "Actual", "Progress"]}>{categories.map(item =>
        <tr key={item.kind + item.category}><td>{item.category}<small>{label[item.kind]}</small></td><td>{money(minor(item.plan, 20_000_000_000))}</td>
          <td>{money(item.actual)}</td><td>{!item.limit ? "Unplanned" : item.kind === "income"
            ? money(item.actual) + " of " + money(item.limit)
            : money(Math.abs(item.limit - item.actual)) + (item.limit >= item.actual ? " left" : " over")}</td></tr>)}</Table> :
        <p className="empty-copy">Set category limits to compare your plan with actual spending.</p>}
      {Number(ledger.settings.emiBudget) > 0 && <p className="muted section-gap">Personal monthly EMI budget · {money(minor(ledger.settings.emiBudget))}</p>}
    </Panel>
    <Panel title="Expected payments"><ObligationTable {...{ledger, asOf}} items={metrics.expected} /></Panel>
    {editing && <Editor title={"Edit budget · " + monthLabel(month)} close={() => setEditing(false)} busy={busy} error={error} submit="Save budget"
      onSave={data => save(s => {
        const planned = (name: string, maximum?: number) => value(data, name) ? amount(data, name, maximum) : 0;
        const expense = Object.fromEntries(s.categories.expense.map((c, i) => [c, planned("expense-" + i, ["Insurance", "Other Expenses"].includes(c) ? 20_000_000_000 : 10_000_000_000)]));
        const income = Object.fromEntries(s.categories.income.map((c, i) => [c, planned("income-" + i)]));
        return saveBudget({...s, settings: {...s.settings, emiBudget: planned("emiBudget")}}, month, {expense, income}, asOf);
      })}>
      <div className="atlas-budget-editor">
        <SlidingTabs
          variant="neutral"
          label="Plan category"
          value={planType}
          reduced={reduced}
          onChange={setPlanType}
          items={kinds.map(kind => ({id: kind, label: label[kind]}))}
        />
        {kinds.map(kind => <div className="atlas-budget-inputs" key={kind} hidden={kind !== planType}>
          {ledger.categories[kind].map((category, i) => <label key={category}>{category}<input
            name={kind + "-" + i} defaultValue={(Number(row(budget[kind])[category]) || 0).toFixed(2)} inputMode="decimal" /></label>)}
        </div>)}
        <details className="atlas-entry-options"><summary><span>EMI budget</span><Icon name="down" className="atlas-summary-caret" /></summary>
          <Input name="emiBudget" label="Personal monthly EMI budget ₹" initial={Number(ledger.settings.emiBudget) || 0} required={false} /></details>
      </div>
    </Editor>}
    {closeWizard && <Editor title={`Month-end close · ${monthLabel(month)}`} close={() => setCloseWizard(false)} busy={busy} error={error} submit="Complete month close"
      onSave={data => save(s => {
        const templateMode = value(data, "nextTemplate") as "last" | "avg3" | "50-30-20";
        const derived = deriveBudgetPlan(s, nextMonth, templateMode, asOf);
        const withNextBudget = saveBudget(s, nextMonth, derived, asOf);
        const existingClosed = rows(row(withNextBudget.settings.dailyV6).closedMonths).filter(m => field(m, "month") !== month);
        return {
          ...withNextBudget,
          settings: {
            ...withNextBudget.settings,
            dailyV6: {
              ...row(withNextBudget.settings.dailyV6),
              closedMonths: [...existingClosed, {month, closedAt: asOf, surplus: metrics.projectedCashSurplus / 100}]
            }
          }
        };
      }, true)}>
      <p className="editor-note">1. Balances checked as of {dateText(asOf)} · 2. Derive {monthLabel(nextMonth)} budget · 3. Archive month close marker.</p>
      <Select name="nextTemplate" label={`Derive ${monthLabel(nextMonth)} budget using`} initial="avg3"
        options={[{id: "avg3", name: "3-month spending average"}, {id: "last", name: "Copy this month's budget"}, {id: "50-30-20", name: "50 / 30 / 20 balanced split"}]} />
    </Editor>}
  </div>;
}

function ObligationTable({items, ledger, asOf, choose}: {items: Obligation[]; ledger: Ledger; asOf: string; choose?: (item: Obligation) => void}) {
  return <><Table headers={["Date", "Payment", "Account / card", "Amount", ""]}>{items.map(item =>
    <tr key={item.id}><td>{item.date}<small>{item.date < asOf ? "Overdue / unrecorded" : "Upcoming"}</small></td>
      <td>{item.name}<small>{item.kind}{item.projected ? " · estimate" : ""}</small></td><td>{accountName(ledger, item.accountId || item.cardId)}</td>
      <td className="number">{money(item.amount)}<small>{item.impact === "card" ? "Card charge" : item.impact === "in" ? "Expected inflow" : "Cash outflow"}</small></td>
      <td>{choose && (item.bill || item.installment || item.statement) && <button onClick={() => choose(item)}>{item.impact === "card" ? "Post" : "Pay"}</button>}</td></tr>)}</Table>
    {!items.length && <p className="empty-copy">No outstanding payments for this selection.</p>}</>;
}

export function CalendarView(props: FeatureProps) {
  const {ledger, month, asOf} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [kind, setKind] = useState(""), [status, setStatus] = useState("due"), [selected, setSelected] = useState("");
  const [layoutMode, setLayoutMode] = useState<"calendar" | "timeline">("calendar");
  const [hideIcsAmounts, setHideIcsAmounts] = useState(false);
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [calendarSyncStatus, setCalendarSyncStatus] = useState("");
  const [payment, setPayment] = useState<Obligation | null>(null);
  const period = displayPeriod(ledger, month, asOf);
  const {expected: due, posted} = periodActivity(ledger, period, asOf);
  const events = [
    ...vehicleReminders(ledger,period.start,period.end).map(item => ({...item,amount:null,kind:"vehicle",
      status:item.date < asOf ? "overdue" : "upcoming",item:undefined})),
    ...due.map(item => ({id: item.id, date: item.date, name: item.name, amount: item.amount, kind: item.bill ? field(item.bill.plan, "kind") : item.installment ? "emi" : item.cardId ? "card" : "other", status: item.date < asOf ? "overdue" : "upcoming", item})),
    ...posted.map(t => ({id: t.id, date: t.date, name: t.note || t.category || t.type, amount: t.signed, kind: t.loanId ? "emi" : t.serviceId || t.billId ? field([...rows(ledger.settings.servicePlans), ...rows(ledger.settings.billRules)].find(p => p.id === (t.serviceId || t.billId)) ?? {}, "kind") : t.type === "cardPayment" ? "card" : t.type, status: "recorded", item: undefined}))
  ].filter(e => (!kind || e.kind === kind) && (status === "all" || status === "due" ? status === "all" || e.status !== "recorded" : e.status === status));
  const active = selected >= period.start && selected <= period.end ? selected : events.find(e => e.date >= asOf)?.date || period.start;
  const days: string[] = [];
  for (let date = period.start; date <= period.end; date = dayShift(date, 1)) days.push(date);
  const kinds = [...new Set(events.map(e => e.kind).filter(Boolean))];
  const timelineDates = [...new Set(events.map(e => e.date))].sort();
  const upcomingOut = due.filter(item => item.impact === "out");
  return <div className="calendar-workspace">
    <div className="calendar-main">
      <Panel title="Your calendar" subtitle="Switch between monthly grid and chronological timeline." action={<div className="button-row">
        <SlidingTabs
          variant="neutral"
          label="Calendar display mode"
          value={layoutMode}
          reduced={reduced}
          onChange={setLayoutMode}
          items={[{id: "calendar", label: "Calendar", icon: "calendar"}, {id: "timeline", label: "Timeline", icon: "activity"}]}
        />
        <label className="checkbox"><input type="checkbox" checked={hideIcsAmounts} onChange={e => setHideIcsAmounts(e.target.checked)} /><span>Mask ₹ in .ics</span></label>
        <button type="button" onClick={() => download("Finance_Atlas_Reminders_" + asOf + ".ics", buildCalendarIcs(ledger, asOf, {hideAmounts: hideIcsAmounts}))}><Icon name="download" /><span>Export .ics calendar</span></button>
        {googleWorkspaceAvailable() && <button type="button" disabled={calendarSyncing} onClick={async () => {
          setCalendarSyncing(true);setCalendarSyncStatus("");
          try {
            const offsetsRaw = row(ledger.settings.integrations).calendarReminderOffsets;
            const reminderOffsetsDays = Array.isArray(offsetsRaw) ? offsetsRaw.map(Number) : undefined;
            const res = await syncLedgerToGoogleCalendar(ledger, asOf, {hideAmounts: hideIcsAmounts, reminderOffsetsDays}, AbortSignal.timeout(45_000));
            setCalendarSyncStatus(`Synced ${res.created} new, ${res.updated} updated to Finance Atlas calendar (${res.email || "Google"}).`);
          } catch (err) {
            setCalendarSyncStatus(err instanceof Error ? err.message : "Google Calendar sync failed.");
          } finally {setCalendarSyncing(false);}
        }}><Icon name="schedule" /><span>{calendarSyncing ? "Syncing…" : "Sync Google Calendar"}</span></button>}
        {googleWorkspaceAvailable() && <button type="button" disabled={calendarSyncing} onClick={async () => {
          setCalendarSyncing(true);setCalendarSyncStatus("");
          try {
            const res = await syncFollowupsToGoogleTasks(ledger, asOf, {hideAmounts: hideIcsAmounts}, AbortSignal.timeout(45_000));
            setCalendarSyncStatus(`Synced ${res.created} new, ${res.updated} updated task(s) to Google Tasks (${res.email || "Google"}).`);
          } catch (err) {
            setCalendarSyncStatus(err instanceof Error ? err.message : "Google Tasks sync failed.");
          } finally {setCalendarSyncing(false);}
        }}><Icon name="check" /><span>{calendarSyncing ? "Syncing…" : "Sync Google Tasks"}</span></button>}
      </div>}>{calendarSyncStatus && <p className="muted" role="status">{calendarSyncStatus}</p>}<div className="atlas-explore-toolbar"><SlidingTabs
        variant="capsule"
        label="Calendar event status"
        value={status}
        reduced={reduced}
        onChange={setStatus}
        items={[{id:"due", label:"To do", icon:"clock"}, {id:"upcoming", label:"Upcoming", icon:"calendar"}, {id:"overdue", label:"Overdue", icon:"bell"}, {id:"recorded", label:"Recorded", icon:"check"}, {id:"all", label:"Everything", icon:"layers"}]}
      /></div><details className="atlas-filter-disclosure"><summary><span>Filter by event type{kind && <span> · Active</span>}</span><Icon name="down" className="atlas-summary-caret" /></summary><div className="filter-row">
        <label htmlFor="cal-event-kind">Bill / event type<select id="cal-event-kind" name="calKind" value={kind} onChange={e => setKind(e.target.value)}><option value="">All types</option>
          {[...new Set([...Object.keys(billKinds), "emi", "card", "expense", "income", "refund", "transfer", "vehicle", ...kinds])].map(id => <option key={id} value={id}>{billKinds[id] || id}</option>)}</select></label>
        <label htmlFor="cal-event-status">Show<select id="cal-event-status" name="calStatus" value={status} onChange={e => setStatus(e.target.value)}>{["due", "upcoming", "overdue", "recorded", "all"].map(id => <option key={id}>{id}</option>)}</select></label>
      </div></details>
      {layoutMode === "calendar" ? <div className="calendar-layout"><div className="calendar-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => <span className="weekday" key={day}>{day}</span>)}
        {Array.from({length: new Date(period.start + "T12:00:00Z").getUTCDay()}, (_, i) => <span key={"pad" + i} />)}
        {days.map(date => {const daily = events.filter(e => e.date === date); return <button key={date} className={"calendar-day" + (date === asOf ? " today" : "")}
          aria-pressed={date === active} aria-label={dateText(date) + (date === asOf ? ", today" : "") + ", " + daily.length + (daily.length === 1 ? " event" : " events")} onClick={() => setSelected(date)}><span>{Number(date.slice(8))}{date.slice(8) === "01" && <small>{monthLabel(date.slice(0, 7)).split(" ")[0]}</small>}</span>
          {daily.length > 0 && <><span className="event-dots">{daily.slice(0, 3).map(e => <i key={e.id} className={e.status} />)}</span><small>{daily.length} event{daily.length > 1 ? "s" : ""}</small></>}</button>;})}
      </div><div className="day-agenda" aria-live="polite"><div className="day-agenda-head"><h3>{dateText(active)}</h3><small>{events.filter(e => e.date === active).length} scheduled</small></div>{events.filter(e => e.date === active).map(e => {
        const acctId = e.item?.cardId || e.item?.accountId;
        const linkedAcct = acctId ? ledger.accounts.find(a => a.id === acctId) : undefined;
        return <article className="agenda-entry" key={e.id}>
          <div className="agenda-entry-top">
            <StatusBadge tone={e.status === "overdue" ? "warning" : e.status === "recorded" ? "success" : "info"} dot>{e.status} · {billKinds[e.kind] || e.kind}</StatusBadge>
            {linkedAcct && institutionFor(linkedAcct) && <InstitutionMark account={linkedAcct} size="sm" />}
          </div>
          <div className="agenda-entry-main"><strong>{e.name}</strong>{e.amount !== null && <span className="number">{money(e.amount)}</span>}</div>
          {e.item && (e.item.bill || e.item.installment || e.item.statement) && <button className="primary" onClick={() => setPayment(e.item!)}>Record {e.item.impact === "card" ? "charge" : "payment"}</button>}
        </article>;})}
        {!events.some(e => e.date === active) && <p className="empty-copy">No matching events on this day.</p>}</div></div>
      : <div className="calendar-timeline" aria-live="polite">
        {timelineDates.length > 0 ? timelineDates.map(date => {
          const dayEvents = events.filter(e => e.date === date);
          const weekdayName = new Intl.DateTimeFormat("en-IN", {weekday: "short", timeZone: "UTC"}).format(new Date(date + "T12:00:00Z"));
          return <section key={date} className={"calendar-timeline-day" + (date === active ? " is-focused" : "")}>
            <header className="calendar-timeline-head">
              <div>
                <strong>{dateText(date)}</strong>
                <small>{date === asOf ? "Today · " : ""}{weekdayName}</small>
              </div>
              <button type="button" onClick={() => {setSelected(date);setLayoutMode("calendar");}}>Open day</button>
            </header>
            <div className="calendar-timeline-items">
              {dayEvents.map(e => {
                const acctId = e.item?.cardId || e.item?.accountId;
                const linkedAcct = acctId ? ledger.accounts.find(a => a.id === acctId) : undefined;
                return <article className="calendar-timeline-item" key={e.id}>
                  <div className="calendar-timeline-meta">
                    <StatusBadge tone={e.status === "overdue" ? "warning" : e.status === "recorded" ? "success" : "info"} dot>{e.status} · {billKinds[e.kind] || e.kind}</StatusBadge>
                    {linkedAcct && institutionFor(linkedAcct) && <InstitutionMark account={linkedAcct} size="sm" />}
                  </div>
                  <div className="calendar-timeline-body">
                    <strong>{e.name}</strong>
                    {e.amount !== null && <span className="number">{money(e.amount)}</span>}
                  </div>
                  {e.item && (e.item.bill || e.item.installment || e.item.statement) && <button type="button" className="primary" onClick={() => setPayment(e.item!)}>Record {e.item.impact === "card" ? "charge" : "payment"}</button>}
                </article>;
              })}
            </div>
          </section>;
        }) : <p className="empty-copy">No matching calendar events in this reporting period.</p>}
      </div>}
      </Panel>
    </div>
    <aside className="calendar-side" aria-label="Upcoming payments summary">
      <Panel title="Upcoming payments" subtitle={upcomingOut.length ? `${upcomingOut.length} scheduled outflow${upcomingOut.length === 1 ? "" : "s"}` : "All caught up for now"}>
        <div className="calendar-pointers">
          <div><small>Cash payments remaining</small><strong>{money(sum(upcomingOut.map(d => d.amount)))}</strong></div>
          <div><small>Unrecorded / overdue</small><strong>{due.filter(d => d.date < asOf).length}</strong></div>
          <div><small>Next payment</small><strong>{due[0]?.name || "All clear"}</strong><small>{due[0]?.date ? dateText(due[0].date) : "—"}</small></div>
        </div>
        {upcomingOut.length > 0 && <div className="upcoming-chips">
          {upcomingOut.slice(0, 6).map(item => <button key={item.id} type="button" data-selected={item.date === active} onClick={() => setSelected(item.date)}>
            <span>{item.name}</span>
            <small>{dateText(item.date)} · {money(item.amount)}</small>
          </button>)}
        </div>}
      </Panel>
    </aside>
    {payment && <PaymentEditor {...props} item={payment} close={() => setPayment(null)} />}
  </div>;
}

export function DailyView(props: FeatureProps) {
  const {ledger, month, asOf, save} = props;
  const [sort, setSort] = useState("latest"), [kind, setKind] = useState("all"), [payment, setPayment] = useState<Obligation | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [digestCopied, setDigestCopied] = useState(false);
  const period = reportPeriod(ledger, month), cash = cashMetrics(ledger, month, asOf);
  const position = netPosition(ledger, asOf), reserve = minor(Number(row(ledger.settings.dailyV6).reservedCash) || 0);
  const upcoming = cash.expected;
  const room = safeToSpendSummary(ledger, month, asOf);
  const todayDue = upcoming.filter(item => item.date === asOf && item.impact === "out");
  const overdueDue = upcoming.filter(item => item.date < asOf && item.impact === "out");
  const yesterday = dayShift(asOf, -1);
  const yesterdaySpent = sum(cash.posted.filter(t => t.date === yesterday && t.type === "expense").map(t => t.signed));
  const recap = weeklyRecapSummary(ledger, month, asOf);
  const entries = [...cash.posted.map(t =>
    ({id: t.id, date: t.date, name: t.note || t.category || t.type, amount: t.signed, kind: t.loanId ? "emi" : t.type, status: t.reversal ? "Reversal" : "Recorded", item: undefined as Obligation | undefined})),
    ...upcoming.map(item => ({id: item.id, date: item.date, name: item.name, amount: item.amount, kind: item.installment ? "emi" : item.bill ? "bill" : item.cardId ? "cardPayment" : "scheduled", status: item.date < asOf ? "Overdue" : "Upcoming", item}))]
    .filter(e => kind === "all" || e.kind === kind).sort((a, b) => sort === "latest" ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date));
  const dates = [...new Set(entries.map(e => e.date))];
  return <div className="stack">
    <Stats items={[["Safe to spend before salary", room.safeBeforeSalary], ["Daily spending room", period.end < asOf ? "Period ended" : room.dailyRoom,
        "After " + money(reserve) + " cash buffer and planned payments"],
      ["Upcoming cash payments", cash.expectedOutflow], ["Cash on hand", position.cash]]} />
    <div className="plan-grid">
      <Panel title="Today card" subtitle={dateText(asOf)} action={!salaryReceipt(ledger, month, asOf) && row(ledger.settings.salary).enabled !== false ?
        <button type="button" className="primary" onClick={() => setWizardOpen(true)}><Icon name="sparkle" /><span>Salary-day wizard</span></button> : undefined}>
        <div className="atlas-today-summary">
          <div><small>Yesterday spent vs daily room</small><strong>{money(yesterdaySpent)} <span className="muted">/ {money(room.dailyRoom)}</span></strong></div>
          <div><small>Due today</small><strong>{todayDue.length} item{todayDue.length === 1 ? "" : "s"}</strong></div>
          <div><small>Overdue</small><StatusBadge tone={overdueDue.length > 0 ? "warning" : "success"} dot>{overdueDue.length} overdue</StatusBadge></div>
        </div>
        {(todayDue.length > 0 || overdueDue.length > 0) ? <ul className="atlas-overview-list">
          {[...overdueDue, ...todayDue].slice(0, 5).map(item => <li key={item.id} className="atlas-widget-line">
            <div><strong>{item.name}</strong><small>{item.date < asOf ? "Overdue · " : "Today · "}{money(item.amount)}</small></div>
            {(item.bill || item.installment || item.statement) && <button type="button" className="primary" onClick={() => setPayment(item)}>Record</button>}
          </li>)}
        </ul> : <p className="muted">No dues left for today. Stay within {money(room.dailyRoom)}/day.</p>}
      </Panel>
      <Panel title="Weekly recap" subtitle={`${dateText(recap.weekStart)} → ${dateText(recap.weekEnd)}`} action={<button type="button" onClick={() => {
        const digest = `Finance Atlas Weekly Recap (${recap.weekStart} to ${recap.weekEnd})\nSpent: ${money(recap.weekSpent)} (Pace: ${money(recap.paceWeekly)})\nTop merchants: ${recap.topMerchants.map(m => `${m.name} ${money(m.amount)}`).join(", ") || "None"}\nNext 7d dues: ${money(recap.nextWeekTotal)} (${recap.nextWeekCount} item(s))\nSafe to spend before salary: ${money(room.safeBeforeSalary)}`;
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(digest).then(() => {setDigestCopied(true);window.setTimeout(() => setDigestCopied(false), 1800);}).catch(() => {});
        }
      }}><Icon name={digestCopied ? "check" : "copy"} /><span>{digestCopied ? "Copied digest" : "Copy recap"}</span></button>}>
        <dl className="compact-details">
          <dt>7-day spending</dt><dd>{money(recap.weekSpent)}</dd>
          <dt>7-day target pace</dt><dd>{money(recap.paceWeekly)}</dd>
          <dt>Next 7 days due</dt><dd>{money(recap.nextWeekTotal)} ({recap.nextWeekCount})</dd>
          <dt>Top merchants</dt><dd>{recap.topMerchants.map(m => `${m.name} (${money(m.amount)})`).join(" · ") || "No expenses yet"}</dd>
        </dl>
      </Panel>
    </div>
    <Panel title="Daily timeline" subtitle="Recorded activity and scheduled events grouped by day">
      <div className="filter-row"><label htmlFor="daily-sort-order">Order<select id="daily-sort-order" name="dailySort" value={sort} onChange={e => setSort(e.target.value)}><option value="latest">Latest first</option><option value="oldest">Oldest first</option></select></label>
        <label htmlFor="daily-event-kind">Events<select id="daily-event-kind" name="dailyKind" value={kind} onChange={e => setKind(e.target.value)}>{["all", "income", "expense", "refund", "transfer", "cardPayment", "emi", "bill"].map(id => <option key={id}>{id}</option>)}</select></label></div>
      <div className="daily-timeline">{dates.map(date => <section className="timeline-day" key={date}>
        <header><h3>{dateText(date)}</h3><small>{date === asOf ? "Today" : new Intl.DateTimeFormat("en-IN", {weekday: "long", timeZone: "UTC"}).format(new Date(date + "T12:00:00Z"))}</small></header>
        <div>{entries.filter(e => e.date === date).map(entry => <article className="timeline-event" key={entry.id}><span className="timeline-dot" />
          <div><StatusBadge tone={entry.status === "Overdue" ? "warning" : entry.status === "Recorded" ? "success" : entry.status === "Upcoming" ? "info" : "neutral"}>{entry.status} · {entry.kind}</StatusBadge><strong>{entry.name}</strong>
            {entry.item && <small>{accountName(ledger, entry.item.accountId || entry.item.cardId)} · {entry.item.pending ? "Pending settlement" : entry.item.impact === "card" ? "Card charge" : entry.item.impact === "in" ? "Expected inflow" : "Cash payment"}</small>}</div><span className="number">{money(entry.amount)}</span>
          {entry.item && (entry.item.bill || entry.item.installment || entry.item.statement) && <button onClick={() => setPayment(entry.item!)}>Record</button>}</article>)}</div>
      </section>)}</div>{!entries.length && <p className="empty-copy">No activity for this period.</p>}
    </Panel>{payment && <PaymentEditor {...props} item={payment} close={() => setPayment(null)} />}
    {wizardOpen && <SalaryWizardDialog {...props} save={save} close={() => setWizardOpen(false)} />}
  </div>;
}

function SalaryWizardDialog({ledger, month, asOf, save, busy, error, close}: FeatureProps & {close: () => void}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const salary = row(ledger.settings.salary);
  const funding = salaryFunding(ledger, month, asOf);
  const banks = ledger.accounts.filter(a => a.type !== "credit");
  const activeGoals = rows(ledger.goals).filter(g => g.active !== false);
  const room = safeToSpendSummary(ledger, month, asOf);
  return <Editor title={`Salary-day wizard · Step ${step} of 4`} close={close} busy={busy} error={error} className="atlas-wide-dialog">
    <div className="stack">
      <div className="atlas-wizard-steps">
        {["1. Record salary", "2. Fund accounts", "3. Allocate goals", "4. Safe-to-spend"].map((label, i) => (
          <StatusBadge key={label} tone={step === i + 1 ? "info" : step > i + 1 ? "success" : "neutral"} dot={step === i + 1}>{label}</StatusBadge>
        ))}
      </div>
      {step === 1 && <div className="stack">
        {funding.receipt ? <p className="muted">Salary receipt for {monthLabel(month)} is already recorded.</p>
          : <form className="stack" onSubmit={async event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            if (await save(s => recordSalary(s, month, {date: value(data, "date"), amount: amount(data, "amount"), accountId: value(data, "account"), initiatedDate: value(data, "date"), mode: "Other", reference: ""}, asOf))) setStep(2);
          }}>
            <Input name="amount" label="Salary credited ₹" initial={Number(salary.amount) || ""} />
            <Input name="date" label="Credited on" type="date" initial={asOf} max={asOf} />
            <Select name="account" label="Receiving account" initial={field(salary, "accountId")} options={banks.map(a => ({id: a.id, name: a.name}))} />
            <button type="submit" className="primary" disabled={busy}><Icon name="check" /><span>Record salary & continue</span></button>
          </form>}
        {funding.receipt && <button type="button" className="primary" onClick={() => setStep(2)}>Next: Fund transfers</button>}
      </div>}
      {step === 2 && <div className="stack">
        <p className="muted">Recommended transfers to cover dues in each linked account:</p>
        <Table headers={["Account", "Dues", "Suggested transfer", ""]}>
          {funding.accounts.map(item => <tr key={item.account.id}><td>{item.account.name}</td><td>{money(item.due)}</td><td>{money(item.required)}</td>
            <td>{item.account.id !== funding.sourceId && item.required > 0 && <button type="button" disabled={busy || !funding.receipt} onClick={() => void save(s => addEntry(s, {
              id: crypto.randomUUID(), type: "transfer", date: asOf, amount: item.required / 100, accountId: funding.sourceId, toId: item.account.id, category: "", note: "Salary funding · " + month
            }, asOf))}>Record transfer</button>}</td></tr>)}
        </Table>
        <div className="button-row"><button type="button" onClick={() => setStep(1)}>Back</button><button type="button" className="primary" onClick={() => setStep(3)}>Next: Allocate goals</button></div>
      </div>}
      {step === 3 && <div className="stack">
        {activeGoals.length ? <form className="stack" onSubmit={async event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const goalId = value(data, "goalId"), amt = amount(data, "goalAmt");
          if (amt > 0 && !await save(s => ({
            ...s,
            goals: rows(s.goals).map(g => g.id === goalId ? {...g, saved: (minor(g.saved) + minor(amt)) / 100} : g),
            settings: {...s.settings, goalMovements: [...rows(s.settings.goalMovements), {id: crypto.randomUUID(), goalId, amount: amt, date: asOf}]}
          }))) return;
          setStep(4);
        }}>
          <Select name="goalId" label="Goal / sinking fund" options={activeGoals.map(g => ({id: field(g, "id"), name: field(g, "name")}))} />
          <Input name="goalAmt" label="Allocate this salary cycle ₹" initial={0} />
          <div className="button-row"><button type="button" onClick={() => setStep(2)}>Back</button><button type="submit" className="primary" disabled={busy}>Allocate & finish</button></div>
        </form> : <div className="stack"><p className="muted">No active goals yet. You can add sinking funds or targets in Goals.</p>
          <div className="button-row"><button type="button" onClick={() => setStep(2)}>Back</button><button type="button" className="primary" onClick={() => setStep(4)}>Next: Review summary</button></div></div>}
      </div>}
      {step === 4 && <div className="stack">
        <Stats items={[["Safe to spend before next salary", room.safeBeforeSalary], ["Daily spending room", room.dailyRoom]]} />
        <p className="muted">Salary allocation complete. Your updated safe-to-spend balance is pinned in the topbar and sidebar.</p>
        <button type="button" className="primary" onClick={close}>Done</button>
      </div>}
    </div>
  </Editor>;
}

export function SalaryView(props: FeatureProps) {
  const {ledger, month, asOf, save, busy} = props;
  const [edit, setEdit] = useState(false), [receive, setReceive] = useState(false), [wizardOpen, setWizardOpen] = useState(false), [transfer, setTransfer] = useState<{id: string; amount: number} | null>(null);
  const salary = row(ledger.settings.salary), cfg = row(ledger.settings.salaryAllocation), funding = salaryFunding(ledger, month, asOf);
  const banks = ledger.accounts.filter(a => a.type !== "credit");
  return <div className="stack">
    <Stats items={[["Expected salary", minor(Number(salary.amount) || 0), salaryDate(ledger, month) || "Configure salary schedule"],
      ["Receipt", funding.receipt ? "Recorded" : "Awaiting entry"], ["Transfers to fund", funding.transferTotal], ["Unassigned payments", sum(funding.unassigned.map(item => item.amount))], ["Funding shortfall", funding.shortfall]]} />
    <Panel title="Salary schedule" subtitle={"Funding cycle · " + funding.start + " to " + funding.end}
      action={<div className="button-row"><button type="button" onClick={() => setWizardOpen(true)}><Icon name="sparkle" /><span>Salary-day wizard</span></button><button onClick={() => setEdit(true)}><Icon name="edit" /><span>Edit schedule</span></button><button className="primary" disabled={Boolean(salaryReceipt(ledger, month, asOf))} onClick={() => setReceive(true)}><Icon name="income" /><span>Record salary</span></button></div>}>
      <p>{accountName(ledger, salary.accountId)} · day {Number(salary.day) || "—"} · weekend adjustment {field(salary, "weekend") || "none"}</p>
      <p className="muted">Transfer suggestions include unpaid bills, upcoming EMIs and issued card statements, including pending payments and overdue amounts. Save a transfer only after moving the money.</p>
    </Panel>
    <Panel title="Salary transfer plan">
      <form onSubmit={event => {event.preventDefault();const data = new FormData(event.currentTarget);void save(s => ({...s, settings: {...s.settings, salaryAllocation: {...row(s.settings.salaryAllocation),
        useExistingBalances: data.has("balances"), useBalances: data.has("balances"), includeOverdue: data.has("overdue"), includeIssuedCards: data.has("issued"),
        cardAccounts: Object.fromEntries(s.accounts.filter(a => a.type === "credit").map(a => [a.id, value(data, "card-" + a.id)])),
        reserves: Object.fromEntries(banks.map(a => [a.id, amount(data, "reserve-" + a.id)]))}}}));}}>
        <fieldset disabled={busy}><div className="filter-row">{ledger.accounts.filter(a => a.type === "credit").map(card =>
          <Select key={card.id} name={"card-" + card.id} label={"Pay " + card.name + " from"} required={false} initial={String(row(cfg.cardAccounts)[card.id] ?? "")} options={banks.map(a => ({id: a.id, name: a.name}))} />)}</div>
        <Check name="balances" label="Use existing account balances to fund dues" initial={cfg.useExistingBalances !== false && cfg.useBalances !== false} />
        <Check name="overdue" label="Include overdue unpaid payments" initial={cfg.includeOverdue !== false} />
        <Check name="issued" label="Reserve for issued card statements due after this cycle" initial={cfg.includeIssuedCards !== false} />
        <Table headers={["Account", "Linked dues", "Available balance", "Keep as buffer ₹", "Suggested funding", ""]}>
          {funding.accounts.map(item => <tr key={item.account.id}><td>{item.account.name}<small>{item.account.id === funding.sourceId ? "Salary source" : ""}</small></td>
            <td>{money(item.due)}<small>{item.items.length} payment(s)</small></td><td>{money(item.available)}</td>
            <td><input name={"reserve-" + item.account.id} aria-label={item.account.name + " buffer"} defaultValue={Number(row(cfg.reserves)[item.account.id] ?? 0)} required inputMode="decimal" /></td>
            <td>{money(item.required)}</td><td>{item.account.id !== funding.sourceId && item.required > 0 && <button type="button" disabled={!funding.receipt} onClick={() => setTransfer({id: item.account.id, amount: item.required})}>Record transfer</button>}</td></tr>)}
        </Table><button className="primary" type="submit">Save funding preferences</button></fieldset>
      </form>
      {funding.unassigned.length > 0 && <p className="error">Assign a payment account for {funding.unassigned.map(item => item.name).join(", ")}.</p>}
      {funding.shortfall > 0 && <p className="error">The salary source is short by {money(funding.shortfall)} after its own payments and buffer.</p>}
    </Panel>
    <Panel title="Payments included"><Table headers={["Due", "Payment", "Fund account", "Amount"]}>{funding.entries.map(item =>
      <tr key={item.id}><td>{item.date}</td><td>{item.name}<small>{item.projected ? "Estimated" : item.pending ? "Pending settlement" : item.kind}</small></td><td>{accountName(ledger, item.target)}</td><td>{money(item.amount)}</td></tr>)}</Table></Panel>
    {edit && <Editor title="Salary & reporting schedule" {...props} close={() => setEdit(false)} onSave={data => save(s => ({...s, settings: {...s.settings,
      salary: {...row(s.settings.salary), enabled: data.has("enabled"), amount: amount(data, "amount"), accountId: value(data, "account"), day: Number(value(data, "day")), startMonth: value(data, "startMonth"), weekend: value(data, "weekend")},
      reportingPeriod: {mode: value(data, "mode"), day: Number(value(data, "day"))}}}))}>
      <Check name="enabled" label="Enable salary schedule" initial={salary.enabled !== false} />
      <Input name="amount" label="Usual salary ₹" initial={Number(salary.amount) || ""} />
      <Select name="account" label="Salary account" initial={field(salary, "accountId")} options={banks.map(a => ({id: a.id, name: a.name}))} />
      <Input name="day" label="Salary credit day" type="number" min={1} max={31} initial={Number(salary.day) || 1} />
      <Input name="startMonth" label="Starts in" type="month" initial={field(salary, "startMonth") || month} />
      <Select name="weekend" label="Weekend payday" initial={field(salary, "weekend") || "none"} options={[{id: "none", name: "Keep date"}, {id: "previous", name: "Previous Friday"}, {id: "next", name: "Next Monday"}]} />
      <Select name="mode" label="Reporting calendar" initial={field(row(ledger.settings.reportingPeriod), "mode") || "salary"} options={[{id: "salary", name: "Salary day to next salary day"}, {id: "calendar", name: "Calendar month"}]} />
    </Editor>}
    {receive && <Editor title={"Record salary · " + month} {...props} close={() => setReceive(false)} onSave={data => save(s =>
      recordSalary(s, month, {date: value(data, "date"), amount: amount(data, "amount"), accountId: value(data, "account"), initiatedDate: value(data, "date"), mode: "Other", reference: ""}, asOf))}>
      <Input name="amount" label="Salary credited ₹" initial={Number(salary.amount) || ""} /><Input name="date" label="Credited on" type="date" initial={asOf} max={asOf} />
      <Select name="account" label="Receiving account" initial={field(salary, "accountId")} options={banks.map(a => ({id: a.id, name: a.name}))} />
    </Editor>}
    {transfer && <Editor title="Record completed salary transfer" {...props} close={() => setTransfer(null)} onSave={data => save(s => addEntry(s, {
      id: crypto.randomUUID(), type: "transfer", date: value(data, "date"), amount: amount(data, "amount"), accountId: funding.sourceId, toId: transfer.id, category: "", note: "Salary funding · " + month
    }, asOf))}><p className="editor-note">{accountName(ledger, funding.sourceId)} → {accountName(ledger, transfer.id)}</p>
      <Input name="amount" label="Transferred ₹" initial={transfer.amount / 100} /><Input name="date" label="Transferred on" type="date" initial={asOf} max={asOf} />
    </Editor>}
    {wizardOpen && <SalaryWizardDialog {...props} close={() => setWizardOpen(false)} />}
  </div>;
}

export function GoalsView(props: FeatureProps) {
  const {ledger, save, month, asOf, busy} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [edit, setEdit] = useState<Row | null>(null), [adjust, setAdjust] = useState<Row | null>(null), [goalFilter, setGoalFilter] = useState<"all" | "goal" | "sinking">("all");
  const allGoals = rows(ledger.goals).filter(g => g.active !== false);
  const goals = allGoals.filter(g => goalFilter === "all" ? true : goalFilter === "sinking" ? field(g, "goalKind") === "sinking" : field(g, "goalKind") !== "sinking");
  return <div className="stack"><Stats items={[["Saved towards goals", sum(allGoals.map(g => minor(g.saved)))], ["Target total", sum(allGoals.map(g => minor(g.target)))], ["Recorded savings this cycle", cashMetrics(ledger, month, asOf).savings]]} />
    <Panel title="Savings goals & sinking funds" action={<button className="primary" aria-label="+ Add goal" onClick={() => setEdit({})}><Icon name="plus" /><span>Add goal</span></button>}>
      <div className="atlas-explore-toolbar"><SlidingTabs variant="neutral" label="Filter goals" value={goalFilter} reduced={reduced} onChange={setGoalFilter}
        items={[{id: "all", label: "All", count: allGoals.length}, {id: "goal", label: "Goals", icon: "target"}, {id: "sinking", label: "Sinking funds", icon: "calendar"}]} /></div>
      <div className="plan-grid">{goals.map(goal => {
        const left = Math.max(0, minor(goal.target) - minor(goal.saved)), deadline = field(goal, "deadline"), isSinking = field(goal, "goalKind") === "sinking";
        const perMonth = sinkingFundMonthly(goal, asOf);
        return <article className="plan-card" key={field(goal, "id")}><div className="panel-head"><h3>{field(goal, "name")}</h3><StatusBadge tone={isSinking ? "info" : "neutral"}>{isSinking ? "Sinking fund ÷ 12" : "Goal"}</StatusBadge></div><strong>{money(minor(goal.saved))}</strong><small>of {money(minor(goal.target))}</small>
          <progress aria-label={field(goal, "name")} max="100" value={Math.min(100, Number(goal.saved) / Math.max(1, Number(goal.target)) * 100)} />
          <p className="muted">{isSinking ? `${money(perMonth)} / month annual sinking set-aside` : deadline ? "By " + monthLabel(deadline) + " · " + money(perMonth) + " per month" : money(left) + " to go"}</p>
          <div className="button-row"><button onClick={() => setAdjust(goal)}><Icon name="plus" /><span>Add / withdraw</span></button><button onClick={() => setEdit(goal)}><Icon name="edit" /><span>Edit</span></button>
            <button disabled={busy} onClick={() => save(s => ({...s, goals: rows(s.goals).map(g => g.id === goal.id ? {...g, active: false} : g)}))}><Icon name="trash" /><span>Archive</span></button></div></article>;
      })}</div>{!goals.length && <p className="empty-copy">Create a savings goal or sinking fund for insurance, festivals, travel or an emergency fund.</p>}
      <p className="muted">Goal allocations earmark money already in your accounts. They do not create a second expense or move funds.</p>
    </Panel>
    {edit && <Editor title={edit.id ? "Edit goal" : "Add goal"} {...props} close={() => setEdit(null)} onSave={data => save(s => {
      const goal = {...edit, id: field(edit, "id") || crypto.randomUUID(), name: value(data, "name"), goalKind: value(data, "goalKind") || "goal", target: amount(data, "target"), saved: edit.id ? Number(edit.saved) : amount(data, "saved"), deadline: value(data, "deadline"), active: true};
      return {...s, goals: edit.id ? rows(s.goals).map(g => g.id === edit.id ? goal : g) : [...rows(s.goals), goal]};
    })}><Input name="name" label="Goal name" initial={field(edit, "name")} maxLength={100} />
      <Select name="goalKind" label="Type" initial={field(edit, "goalKind") || "goal"} options={[{id: "goal", name: "Target goal"}, {id: "sinking", name: "Annual sinking fund (auto ÷ 12)"}]} />
      <Input name="target" label="Target / annual ₹" initial={Number(edit.target) || ""} />
      {!edit.id && <Input name="saved" label="Already allocated ₹" initial={0} />}<Input name="deadline" label="Target month" type="month" required={false} initial={field(edit, "deadline")} />
    </Editor>}
    {adjust && <Editor title="Adjust goal allocation" {...props} close={() => setAdjust(null)} onSave={data => save(s => {
      const requested = amount(data, "amount");
      const delta = requested * (value(data, "direction") === "withdraw" ? -1 : 1);
      if (requested <= 0 || minor(adjust.saved) + minor(delta) < 0) throw new Error("Enter a positive amount within this goal's saved allocation.");
      return {...s, goals: rows(s.goals).map(g => g.id === adjust.id ? {...g, saved: (minor(g.saved) + minor(delta)) / 100} : g),
        settings: {...s.settings, goalMovements: [...rows(s.settings.goalMovements), {id: crypto.randomUUID(), goalId: adjust.id, amount: delta, date: asOf}]}};
    })}><Select name="direction" label="Action" initial="add" options={[{id: "add", name: "Add allocation"}, {id: "withdraw", name: "Withdraw allocation"}]} /><Input name="amount" label="Amount ₹" /></Editor>}
  </div>;
}

export function ForecastView({ledger, month, asOf, save, busy}: FeatureProps) {
  const first = reportPeriod(ledger, month);
  const forecasts = Array.from({length: 12}, (_, i) => {
    const label = monthShift(month, i);
    return {month: label, ...cashMetrics(ledger, label, asOf)};
  });
  const anchor = dayShift(first.start, -1) < asOf ? dayShift(first.start, -1) : asOf;
  let running = netPosition(ledger, anchor).cash;
  const savedScenarios = rows(row(ledger.settings.dailyV6).scenarios) as unknown as ScenarioInput[];
  const [name, setName] = useState("Salary raise +15%");
  const [raisePct, setRaisePct] = useState("15");
  const [bonus, setBonus] = useState("50000");
  const [expenseDelta, setExpenseDelta] = useState("0");
  const [loanEmi, setLoanEmi] = useState("0");
  const draftScenario: ScenarioInput = {
    id: "preview",
    name: name || "What-if scenario",
    salaryRaisePct: Number(raisePct) || 0,
    oneTimeBonusMinor: Math.round((Number(bonus) || 0) * 100),
    monthlyExpenseDeltaMinor: Math.round((Number(expenseDelta) || 0) * 100),
    newLoanEmiMinor: Math.round((Number(loanEmi) || 0) * 100),
  };
  const previewResult = evaluateScenario(ledger, month, asOf, draftScenario);
  return <div className="stack"><Stats items={[["Expected inflow", sum(forecasts.map(f => f.expectedIncome))], ["Expected cash outflow", sum(forecasts.map(f => f.expectedOutflow))],
    ["Future personal bank EMIs", sum(forecasts.map(f => f.bankEmiExpected))]]} />
    <Panel title="Scenario sandbox (What-if planner)" subtitle="Model changes against your live ledger without modifying real accounts">
      <div className="filter-row">
        <label>Scenario name<input value={name} onChange={e => setName(e.target.value)} maxLength={60} /></label>
        <label>Salary change %<input type="number" value={raisePct} onChange={e => setRaisePct(e.target.value)} /></label>
        <label>One-time bonus ₹<input type="number" value={bonus} onChange={e => setBonus(e.target.value)} /></label>
        <label>Monthly expense change ₹<input type="number" value={expenseDelta} onChange={e => setExpenseDelta(e.target.value)} /></label>
        <label>New loan EMI ₹/mo<input type="number" value={loanEmi} onChange={e => setLoanEmi(e.target.value)} /></label>
      </div>
      <div className="plan-grid">
        <article className="plan-card"><h3>Baseline trajectory</h3>
          <p>12m net worth: <strong>{money(previewResult.base12NetWorth)}</strong></p>
          <p>24m net worth: <strong>{money(previewResult.base24NetWorth)}</strong></p>
        </article>
        <article className="plan-card"><h3>{draftScenario.name}</h3>
          <p>12m net worth: <strong>{money(previewResult.scenario12NetWorth)}</strong></p>
          <p>24m net worth: <strong>{money(previewResult.scenario24NetWorth)}</strong></p>
          <small>{previewResult.monthlyDelta >= 0 ? "+" : ""}{money(previewResult.monthlyDelta)} monthly surplus delta</small>
        </article>
      </div>
      <div className="button-row section-gap">
        <button type="button" className="primary" disabled={busy || !name.trim()} onClick={() => void save(s => ({
          ...s, settings: {...s.settings, dailyV6: {...row(s.settings.dailyV6), scenarios: [...rows(row(s.settings.dailyV6).scenarios), {...draftScenario, id: crypto.randomUUID()}].slice(-8)}}
        }))}><Icon name="plus" /><span>Save scenario</span></button>
      </div>
      {savedScenarios.length > 0 && <Table headers={["Saved scenario", "Monthly delta", "12m net worth", "24m net worth", ""]}>
        {savedScenarios.map(sc => {
          const ev = evaluateScenario(ledger, month, asOf, sc);
          return <tr key={sc.id}><td>{sc.name}</td><td>{money(ev.monthlyDelta)}</td><td>{money(ev.scenario12NetWorth)}</td><td>{money(ev.scenario24NetWorth)}</td>
            <td><button type="button" disabled={busy} onClick={() => void save(s => ({...s, settings: {...s.settings, dailyV6: {...row(s.settings.dailyV6), scenarios: rows(row(s.settings.dailyV6).scenarios).filter(x => x.id !== sc.id)}}}))}>Remove</button></td></tr>;
        })}
      </Table>}
    </Panel>
    <Panel title="12-month cash-flow plan" subtitle="Known schedules and recorded entries. Unplanned spending is outside this forecast.">
      <Table headers={["Period", "Expected inflow", "Actual outflow", "Expected outflow", "Bank EMIs left", "Card postings left", "Projected cash balance"]}>
        {forecasts.map(item => {running += item.inflow - item.outflow + item.expectedIncome - item.expectedOutflow; return <tr key={item.month}>
          <td>{monthLabel(item.month)}<small>{item.start} → {item.end}</small></td><td className="number">{money(item.expectedIncome)}</td><td className="number">{money(item.outflow)}</td><td className="number">{money(item.expectedOutflow)}</td>
          <td className="number">{money(item.bankEmiExpected)}</td><td className="number">{money(item.cardEmiExpected)}</td><td className="number">{money(running)}</td></tr>;})}
      </Table>
    </Panel>
  </div>;
}
