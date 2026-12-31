"use client";

import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { DisclosureDrawer } from "./motion-primitives";
import { SlidingTabs, StatusBadge } from "./components-21st";
import { dayShift, field, hasReversal, kinds, minor, money, reportPeriod, row, type Entry } from "../lib/ledger";
import { billRows, confirmScheduled, linkExistingBill, postedRows, reverseEntry, splitPayment } from "../lib/finance";
import { linkTransactionToVehicle, vehicleExpenseClassifications, workspaceRows } from "../lib/assets";
import {collectionTag, transactionTags} from "../lib/finance-answers";
import {accountName, amount, dateText, Editor, Input, Panel, Select, Table, value, type FeatureProps} from "./feature-ui";
import {canonicalMerchantName} from "../lib/quick-add";
import {InstitutionMark} from "./accounts";
import { institutionFor } from "../lib/brands";
import { SpendMapPanel, PlaceLookupControl } from "./spend-map";
import { withRememberedPlace } from "../lib/google-maps";
import type { PlaceLocation } from "../lib/ledger";
import { Icon } from "./icons";

export function LedgerHistory(props: FeatureProps & {search: string; clearSearch: () => void; openReceipts: () => void}) {
  const {ledger, month, asOf, save, busy, search, clearSearch} = props;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [type, setType] = useState(""), [source, setSource] = useState(""), [accountType, setAccountType] = useState(""), [categoryFilter, setCategoryFilter] = useState(""), [modeFilter, setModeFilter] = useState(""), [minRupees, setMinRupees] = useState(""), [sort, setSort] = useState("latest"), [page, setPage] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [allDates, setAllDates] = useState(Boolean(search));
  const [selected, setSelected] = useState<Entry | null>(null), [operation, setOperation] = useState(""), [split, setSplit] = useState(false);
  const [editPlace, setEditPlace] = useState<PlaceLocation | null | undefined>(undefined);
  const period = reportPeriod(ledger, month);
  const start = allDates ? "0001-01-01" : period.start, end = allDates ? "9999-12-31" : period.end;
  const actual = postedRows(ledger, start, end, asOf);
  const scheduled: (Entry & {signed: number})[] = ledger.transactions.filter(t => t.date > asOf && t.date >= start && t.date <= end).map(t => ({...t, signed: minor(t.amount)}));
  const minMinor = Number(minRupees) > 0 ? Math.round(Number(minRupees) * 100) : 0;
  const entries = [...actual, ...scheduled]
    .filter(t => (!type || t.type === type) && (!source || t.accountId === source || t.toId === source) &&
      (!categoryFilter || t.category === categoryFilter) &&
      (!modeFilter || field(t, "paymentMode") === modeFilter) &&
      (!minMinor || Math.abs(t.signed) >= minMinor) &&
      (!accountType || ledger.accounts.some(a => a.type === accountType && (a.id === t.accountId || a.id === t.toId))) &&
      (!search || [t.note, canonicalMerchantName(t.note || "", ledger), t.category, t.person, field(t, "transactionRef"), t.location?.label, t.location?.city, ...transactionTags(t), accountName(ledger, t.accountId), accountName(ledger, t.toId)].some(text => text?.toLowerCase().includes(search.toLowerCase()))))
    .sort((a, b) => sort === "latest" ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date));
  const pages = Math.max(1, Math.ceil(entries.length / 50)), current = Math.min(page, pages - 1), visible = entries.slice(current * 50, current * 50 + 50);
  const detail = selected && ledger.transactions.find(t => t.id === selected.id);
  const vehicles = workspaceRows(ledger, "vehicles");
  const detailVehicleLink = detail ? workspaceRows(ledger, "vehicleLinks").find(l => l.transactionId === detail.id) : undefined;
  const detailVehicle = detailVehicleLink ? vehicles.find(v => v.id === detailVehicleLink.vehicleId) : undefined;
  const matches = detail ? billRows(ledger, dayShift(detail.date, -32), dayShift(detail.date, 32), asOf).filter(b => !b.paid && !b.transaction) : [];
  const filtersActive = Boolean(type || source || accountType || categoryFilter || modeFilter || minRupees || sort !== "latest" || allDates);
  const resetFilters = () => {setType("");setSource("");setAccountType("");setCategoryFilter("");setModeFilter("");setMinRupees("");setSort("latest");setAllDates(false);setPage(0);};
  return <><div className="atlas-ledger"><Panel title="Activity" action={<button onClick={() => setSplit(true)}><Icon name="sliders" /><span>Split payment</span></button>}>
    {search && <div className="atlas-search-chip"><Icon name="search" /><span>Results for “{search}”</span><button type="button" onClick={clearSearch}><Icon name="close" /><span>Clear search</span></button></div>}
    <div className="atlas-explore-toolbar"><SlidingTabs
      variant="capsule"
      label="Filter transactions by type"
      value={type}
      reduced={reduced}
      onChange={next => {setType(next);setPage(0);}}
      items={[{id:"", label:"All activity", icon:"layers"}, ...Object.entries(kinds).filter(([id]) => ["expense", "income", "transfer"].includes(id)).map(([id,name]) => ({id,label:name,icon:id === "income" ? "income" as const : id === "transfer" ? "transfer" as const : "expense" as const}))]}
    /><span className="atlas-result-count" aria-live="polite">{entries.length} {entries.length === 1 ? "entry" : "entries"}</span></div>
    <details className="atlas-filter-disclosure" open={filtersOpen} onToggle={event => setFiltersOpen(event.currentTarget.open)}>
      <summary><span>More filters {filtersActive && <span>· Active</span>}</span><Icon name="down" className="atlas-summary-caret" /></summary>
      <DisclosureDrawer open={filtersOpen} reduced={reduced}>
        <div className="filter-row"><label htmlFor="tx-type">Transaction type<select id="tx-type" name="txType" value={type} onChange={e => {setType(e.target.value);setPage(0);}}><option value="">All types</option>{Object.entries(kinds).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
          <label htmlFor="tx-acct-type">Account type<select id="tx-acct-type" name="txAcctType" value={accountType} onChange={e => {setAccountType(e.target.value);setPage(0);}}><option value="">All types</option><option value="bank">Bank</option><option value="credit">Credit card</option><option value="cash">Cash</option></select></label>
          <label htmlFor="tx-account">Account / card<select id="tx-account" name="txAccount" value={source} onChange={e => {setSource(e.target.value);setPage(0);}}><option value="">All accounts</option>{ledger.accounts.map(a => <option value={a.id} key={a.id}>{a.name}</option>)}</select></label>
          <label htmlFor="tx-cat">Category<select id="tx-cat" name="txCategory" value={categoryFilter} onChange={e => {setCategoryFilter(e.target.value);setPage(0);}}><option value="">All categories</option>{[...new Set([...ledger.categories.expense, ...ledger.categories.income])].map(c => <option value={c} key={c}>{c}</option>)}</select></label>
          <label htmlFor="tx-mode">Mode<select id="tx-mode" name="txMode" value={modeFilter} onChange={e => {setModeFilter(e.target.value);setPage(0);}}><option value="">All modes</option>{["UPI", "Credit card", "Auto-debit", "Bank transfer", "Cash", "Other"].map(m => <option value={m} key={m}>{m}</option>)}</select></label>
          <label htmlFor="tx-min">Min ₹<input id="tx-min" name="txMin" type="number" min={0} placeholder="0" value={minRupees} onChange={e => {setMinRupees(e.target.value);setPage(0);}} /></label>
          <label htmlFor="tx-order">Order<select id="tx-order" name="txOrder" value={sort} onChange={e => {setSort(e.target.value);setPage(0);}}><option value="latest">Latest first</option><option value="oldest">Oldest first</option></select></label>
          <label htmlFor="tx-range">Date range<select id="tx-range" name="txRange" value={allDates ? "all" : "period"} onChange={e => {setAllDates(e.target.value === "all");setPage(0);}}>
            <option value="period">Selected reporting period</option><option value="all">All dates</option></select></label></div>
        {filtersActive && <button type="button" className="atlas-clear-filters" onClick={resetFilters}><Icon name="refresh" /><span>Reset filters</span></button>}
      </DisclosureDrawer>
    </details>
    {entries.length > 0 ? <Table headers={["Date / description", "Type / category", "Account", "Amount", "Status", ""]}>{visible.map(entry => {
      const labelText = entry.note || kinds[entry.type];
      const badgeTone = entry.reversal || (entry.date <= asOf && hasReversal(ledger, entry.id, asOf)) ? "neutral" : entry.date > asOf ? "warning" : entry.statementBacked ? "info" : "success";
      const statusText = entry.reversal ? "Reversal" : entry.statementBacked ? "Statement confirmed" : entry.date > asOf ? "Scheduled" : hasReversal(ledger, entry.id, asOf) ? "Reversed" : "Recorded";
      const isInflow = (entry.type === "income" || entry.type === "refund") && !entry.reversal && entry.signed > 0;
      const isOutflow = entry.type === "expense" && !entry.reversal && entry.signed > 0;
      const amountText = (isInflow ? "+" : isOutflow ? "−" : "") + money(entry.signed);
      const txIcon = entry.type === "income" ? "income" : entry.type === "refund" ? "refresh" : entry.type === "transfer" ? "transfer" : entry.type === "cardPayment" ? "card" : "expense";
      const txAccount = ledger.accounts.find(a => a.id === entry.accountId);
      return <tr key={entry.id}><td><div className="atlas-tx-lead"><span className="atlas-tx-avatar" data-kind={entry.type} aria-hidden="true"><Icon name={txIcon} /></span><div><strong>{labelText}</strong><small>{dateText(entry.date)}</small>
        {(entry.person || entry.collection || field(entry, "transactionRef") || entry.location?.label) && <small>{[entry.person, entry.collection && "#" + entry.collection, entry.location?.label, field(entry, "transactionRef") && "Ref " + field(entry, "transactionRef")].filter(Boolean).join(" · ")}</small>}</div></div></td><td>{kinds[entry.type]}<small>{entry.category}</small></td>
        <td><span className="atlas-tx-account-cell">{txAccount && institutionFor(txAccount) && <InstitutionMark account={txAccount} size="sm" />}<span>{accountName(ledger, entry.accountId)}</span></span>{entry.toId && <small>→ {accountName(ledger, entry.toId)}</small>}</td><td className={"number" + (isInflow ? " atlas-amt-pos" : "")}>{amountText}</td>
        <td><StatusBadge tone={badgeTone} dot>{statusText}</StatusBadge></td>
        <td>{!entry.reversal && !entry.statementBacked && <button onClick={() => {setSelected(entry);setOperation("");setEditPlace(undefined);}}><span>Details</span><Icon name="right" /></button>}</td></tr>;
    })}</Table>
    : <div className="atlas-explore-empty"><strong>Nothing to show yet</strong><p>{allDates ? "No entries match these filters." : "No matching entries in this reporting period."}</p>{filtersActive && <button type="button" onClick={resetFilters}><Icon name="refresh" /><span>Clear filters</span></button>}</div>}
    {pages > 1 && <div className="pagination"><span>{entries.length} matching entries · page {current + 1} of {pages}</span>
      <button disabled={current === 0} onClick={() => setPage(current - 1)}><Icon name="left" /><span>Previous</span></button><button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><span>Next</span><Icon name="right" /></button></div>}
  </Panel><SpendMapPanel ledger={ledger} entries={entries} /></div>
  {detail && !operation && <Editor title="Transaction details" {...props} close={() => setSelected(null)}>
    <dl className="compact-details"><dt>Description</dt><dd>{detail.note || kinds[detail.type]}</dd><dt>Amount</dt><dd>{money(minor(detail.amount))}</dd>
      <dt>Date</dt><dd>{detail.date}</dd><dt>Account</dt><dd>{accountName(ledger, detail.accountId)}</dd><dt>Category</dt><dd>{detail.category || kinds[detail.type]}</dd>
      {detail.location && <><dt>Place (Maps)</dt><dd>{detail.location.label}{detail.location.city ? ` · ${detail.location.city}` : ""}</dd></>}
      <dt>Transaction ID / Ref</dt><dd>{field(detail, "transactionRef") || "—"}</dd>
      {vehicles.length > 0 && <><dt>Vehicle</dt><dd>{detailVehicle ? `${field(detailVehicle, "name")} · ${field(detailVehicleLink ?? {}, "classification")}` : "None"}</dd></>}
      <dt>Linked plan</dt><dd>{String(detail.loanId || detail.serviceId || detail.billId || detail.cardStatementId || detail.receivableLoanId || "None")}</dd>
      <dt>Reconciled</dt><dd><StatusBadge tone={row(row(ledger.settings.dailyV6).reconciled)[detail.id] ? "success" : "neutral"} dot>{row(row(ledger.settings.dailyV6).reconciled)[detail.id] ? "Yes" : "No"}</StatusBadge></dd></dl>
    <div className="button-row section-gap"><button onClick={() => setOperation("notes")}>Edit description / category</button>
      {detail.date > asOf ? <><button onClick={() => setOperation("confirm")}>Confirm actual posting</button><button disabled={busy}
        onClick={() => setOperation("cancel")}>Cancel scheduled entry</button></> : !hasReversal(ledger, detail.id, asOf) && <button onClick={() => setOperation("reverse")}>Reverse entry</button>}
      {detail.type === "expense" && !detail.billId && !detail.serviceId && !detail.loanId && detail.date <= asOf && <button onClick={() => setOperation("link")}>Link existing debit to bill</button>}
      <button onClick={() => {setSelected(null);props.openReceipts();}}>Receipts</button></div>
  </Editor>}
  {detail && operation && <Editor title={operation === "cancel" ? "Cancel scheduled entry?" : operation === "reverse" ? "Reverse entry" : operation === "confirm" ? "Confirm scheduled posting" : operation === "link" ? "Link existing debit" : "Edit transaction details"}
    {...props} submit={operation === "cancel" ? "Remove scheduled entry" : undefined} close={() => {setOperation("");setSelected(null);}} onSave={data => save(s => {
      if (operation === "cancel") {
        const current = s.transactions.find(t => t.id === detail.id);
        if (!current || current.date <= asOf) throw Error("This entry has already posted. Reverse it from transaction details.");
        return {...s, transactions: s.transactions.filter(t => t.id !== detail.id)};
      }
      if (operation === "reverse") return reverseEntry(s, detail.id, value(data, "date"), value(data, "reason"), asOf);
      if (operation === "confirm") return confirmScheduled(s, detail.id, value(data, "date"), asOf);
      if (operation === "link") return linkExistingBill(s, detail.id, value(data, "bill"), asOf);
      const resolvedPlace = editPlace !== undefined ? editPlace : detail.location;
      const updated = {...s, transactions: s.transactions.map(t => {
        if (t.id !== detail.id) return t;
        const copy = {...t, note: value(data, "note"), category: value(data, "category") || t.category,
          person: value(data, "person"), collection: collectionTag(value(data, "collection")),
          transactionRef: value(data, "transactionRef").trim().slice(0, 80)};
        if (resolvedPlace) copy.location = resolvedPlace;
        else delete copy.location;
        return copy;
      })};
      const withPlaceCache = resolvedPlace ? withRememberedPlace(updated, value(data, "note") || resolvedPlace.label, resolvedPlace) : updated;
      if (!["expense", "refund"].includes(detail.type) || !vehicles.length) return withPlaceCache;
      return linkTransactionToVehicle(withPlaceCache, {
        transactionId: detail.id,
        vehicleId: value(data, "vehicleId"),
        classification: value(data, "vehicleClassification"),
        odometerKm: Number(value(data, "vehicleOdometer") || 0) || undefined,
      });
    })}>
    {operation === "cancel" && <p>{detail.note || kinds[detail.type]} on {detail.date} will be removed from upcoming transactions.</p>}
    {(operation === "reverse" || operation === "confirm") && <Input name="date" label="Actual date" type="date" initial={asOf} max={asOf} />}
    {operation === "reverse" && <Input name="reason" label="Reason for reversal" maxLength={300} />}
    {operation === "notes" && <><Input name="note" label="Description / tags" initial={detail.note || ""} required={false} maxLength={1200} />
      <Input name="transactionRef" label="Transaction ID / UTR / Ref" initial={field(detail, "transactionRef")} required={false} maxLength={80} />
      <Input name="person" label="Person" initial={detail.person} required={false} maxLength={80} />
      <Input name="collection" label="Collection" initial={detail.collection} required={false} maxLength={60} />
      {detail.type !== "transfer" && detail.type !== "cardPayment" && <PlaceLookupControl
        ledger={ledger}
        query={detail.note || ""}
        allowedCategories={detail.type === "income" ? ledger.categories.income : ledger.categories.expense}
        selected={editPlace !== undefined ? editPlace : (detail.location ?? null)}
        disabled={busy}
        onSelect={s => setEditPlace({placeId: s.placeId, label: s.label, ...(s.address ? {address: s.address} : {}), ...(s.city ? {city: s.city} : {}), ...(s.lat !== undefined ? {lat: s.lat} : {}), ...(s.lng !== undefined ? {lng: s.lng} : {}), ...(s.placeType ? {placeType: s.placeType} : {})})}
        onClear={() => setEditPlace(null)}
      />}
      {!detail.loanId && !detail.receivableLoanId && !detail.serviceId && !detail.billId && (detail.type === "income" || detail.type === "expense" || detail.type === "refund") &&
        <Select name="category" label="Category" initial={detail.category} options={(detail.type === "income" ? ledger.categories.income : ledger.categories.expense).map(c => ({id: c, name: c}))} />}
      {["expense", "refund"].includes(detail.type) && vehicles.length > 0 && <>
        <Select name="vehicleId" label="Linked vehicle" required={false} initial={field(detailVehicleLink ?? {}, "vehicleId")}
          options={vehicles.map(v => ({id: field(v, "id"), name: field(v, "name")}))} />
        <Select name="vehicleClassification" label="Vehicle cost type" initial={field(detailVehicleLink ?? {}, "classification") || "Fuel or charging"}
          options={vehicleExpenseClassifications.map(c => ({id: c, name: c}))} />
        <Input name="vehicleOdometer" label="Odometer km (optional)" type="number" min={0} initial={Number(detailVehicleLink?.odometerKm) || 0} required={false} />
      </>}</>}
    {operation === "link" && <><Select name="bill" label="Unpaid bill occurrence" options={matches.map(b => ({id: b.key, name: b.date + " · " + field(b.plan, "name")}))} />
      <p className="editor-note">This links the existing debit. It creates no second payment.</p></>}
  </Editor>}
  {split && <SplitEditor {...props} close={() => setSplit(false)} />}
  </>;
}

function SplitEditor(props: FeatureProps & {close: () => void}) {
  const [count, setCount] = useState(2);
  return <Editor title="Split an expense by category" {...props} onSave={data => props.save(s => splitPayment(s, value(data, "date"), value(data, "account"), amount(data, "total"),
    Array.from({length: count}, (_, i) => ({category: value(data, "category-" + i), amount: amount(data, "amount-" + i), note: value(data, "note-" + i)})), props.asOf))}>
    <Input name="date" label="Paid / charged on" type="date" initial={props.asOf} max={props.asOf} /><Input name="total" label="Total payment ₹" />
    <Select name="account" label="Payment account" options={props.ledger.accounts.map(a => ({id: a.id, name: a.name}))} />
    <label htmlFor="split-parts-count">Number of parts<select id="split-parts-count" name="splitParts" value={count} onChange={e => setCount(Number(e.target.value))}>{[2, 3, 4, 5, 6, 8, 10, 12].map(n => <option key={n}>{n}</option>)}</select></label>
    {Array.from({length: count}, (_, i) => <div className="split-part" key={i}><Select name={"category-" + i} label={"Part " + (i + 1) + " category"} options={props.ledger.categories.expense.map(c => ({id: c, name: c}))} />
      <Input name={"amount-" + i} label="Amount ₹" /><Input name={"note-" + i} label="Notes / tags" required={false} maxLength={1100} /></div>)}
  </Editor>;
}
