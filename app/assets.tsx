import {useEffect, useEffectEvent, useRef, useState} from "react";
import {
  financialYear, linkTransactionToVehicle, portfolio, putFinancialRecord, taxFigures, unitsScale,
  vehicleAnalytics, vehicleExpenseClassifications, workspaceRows, yearLabel
} from "../lib/assets";
import {saveTransaction} from "../lib/finance";
import {portfolioAnalytics} from "../lib/intelligence";
import {download} from "../lib/files";
import {checkedJson, cloudConfigured, cloudConnected, cloudFetch, json} from "../lib/cloud";
import {desktopInvoke,isDesktop} from "../lib/desktop";
import {dayShift, displayPeriod, field, minor, money, row, validDate, type Row} from "../lib/ledger";
import {deviceRecord} from "../lib/vault";
import {exportLedgerToGoogleSheet, googleWorkspaceAvailable} from "../lib/google-workspace";
import {documentHints} from "../lib/documents";
import {useDocumentIndex} from "./document-index";
import {amount, Editor, Input, Panel, Select, Stats, Table, value, type FeatureProps} from "./feature-ui";
import {Icon} from "./icons";

function PublicSource({url,title}: {url:string; title:string}) {
  return <a href={url} target="_blank" rel="noreferrer" onClick={event => {
    if (!isDesktop()) return;
    event.preventDefault();
    void desktopInvoke("open_public_source",{address:url}).catch(() => {});
  }}>{title}</a>;
}

export function TaxView(props: FeatureProps & {openDocuments: () => void; scope: string; vaultKey: CryptoKey}) {
  const {ledger, asOf, save, busy, openDocuments, scope, vaultKey} = props;
  const current = financialYear(asOf), [year, setYear] = useState(current);
  const [edit, setEdit] = useState(false);
  const [evidenceId, setEvidenceId] = useState("");
  const documents = useDocumentIndex(scope,vaultKey).filter(item => item.kind === "Tax evidence");
  const selected = documents.find(item => item.id === evidenceId);
  const suggestions = selected ? documentHints(selected) : undefined;
  const facts = taxFigures(ledger, year, asOf);
  const capGains = portfolioAnalytics(ledger, asOf);
  const dedCfg = row(row(ledger.settings.dailyV6).taxDeductions);
  const ded80c = Math.min(15_000_000, minor(Number(dedCfg.sec80c) || 0));
  const dedNps = Math.min(5_000_000, minor(Number(dedCfg.sec80ccd) || 0));
  const ded80d = Math.min(10_000_000, minor(Number(dedCfg.sec80d) || 0));
  const dedHra = Math.max(0, minor(Number(dedCfg.hra) || 0));
  return <div className="stack">
    <Panel title="India tax estimate" action={<div className="button-row"><button onClick={openDocuments}><Icon name="file" /><span>Open evidence library</span></button>
      <button type="button" onClick={() => download(`Finance_Atlas_ITR_Summary_${yearLabel(year)}.json`, JSON.stringify({
        year: yearLabel(year), salary: facts.salary / 100, interest: facts.interest / 100, tds: facts.tds / 100,
        deductions: {sec80c: ded80c / 100, sec80ccd1b: dedNps / 100, sec80d: ded80d / 100, hra: dedHra / 100},
        estimate: facts.estimate, capitalGains: {stcg: capGains.totalStcg / 100, ltcg: capGains.totalLtcg / 100}
      }, null, 2))}><Icon name="download" /><span>Export ITR pack</span></button>
      <button className="primary" onClick={() => setEdit(true)}><Icon name="edit" /><span>Review tax inputs</span></button></div>}>
      <label>Financial year<select value={year} onChange={event => setYear(Number(event.target.value))}>
        {[...new Set([current, 2026, 2025])].sort((a,b) => b-a).map(item => <option key={item} value={item}>{yearLabel(item)}</option>)}</select></label>
      {documents.length > 0 && <label>Extracted evidence to review<select value={evidenceId} onChange={event => setEvidenceId(event.target.value)}>
        <option value="">Use current ledger information</option>{documents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <p className="muted">For resident individuals under 60 with salary and interest only, up to ₹50 lakh gross income. Review credits for gross salary and confirm eligible deductions from your evidence.</p>
      <div className="atlas-stat-grid">
        <div>Paycheck credits in ledger <strong data-sensitive>{money(facts.ledgerSalary)}</strong></div>
        <div>Interest credits in ledger <strong data-sensitive>{money(facts.ledgerInterest)}</strong></div>
        <div>Confirmed gross salary <strong data-sensitive>{facts.inputs.salary === undefined ? "Needs review" : money(facts.salary)}</strong></div>
        <div>Confirmed TDS <strong data-sensitive>{facts.inputs.tds === undefined ? "Needs review" : money(facts.tds)}</strong></div>
      </div>
      {facts.estimate ? <Table headers={["Regime", "Estimated tax", "After TDS"]}>
        <tr><td>Old regime</td><td data-sensitive>{money(facts.estimate.old)}</td><td data-sensitive>{money(facts.estimate.oldAfterTds)}</td></tr>
        <tr><td>New regime</td><td data-sensitive>{money(facts.estimate.modern)}</td><td data-sensitive>{money(facts.estimate.modernAfterTds)}</td></tr>
      </Table> : <p className="muted">Confirm a supported tax year, income profile, and gross salary to compare both regimes.</p>}
      <PublicSource url="https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/income-and-tax-estimator-um"
        title="Income Tax Department estimator guide" />
    </Panel>
    <Panel title="Itemized deductions (Old regime)" subtitle="Statutory limits apply across Section 80C, 80CCD(1B), 80D and HRA">
      <form className="filter-row" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void save(s => ({...s, settings: {...s.settings, dailyV6: {...row(s.settings.dailyV6), taxDeductions: {
          sec80c: amount(data, "sec80c"), sec80ccd: amount(data, "sec80ccd"), sec80d: amount(data, "sec80d"), hra: amount(data, "hra")
        }}}}));
      }}>
        <Input name="sec80c" label="80C ₹ (max 1.5L)" initial={Number(dedCfg.sec80c) || 0} required={false} />
        <Input name="sec80ccd" label="80CCD(1B) NPS ₹ (max 50k)" initial={Number(dedCfg.sec80ccd) || 0} required={false} />
        <Input name="sec80d" label="80D Health ₹" initial={Number(dedCfg.sec80d) || 0} required={false} />
        <Input name="hra" label="HRA exempt ₹" initial={Number(dedCfg.hra) || 0} required={false} />
        <button type="submit" disabled={busy}>Save deductions</button>
      </form>
      <p className="muted">Eligible old-regime total tracked: <strong>{money(ded80c + dedNps + ded80d + dedHra)}</strong> · Non-TDS advance tax dates: Jun 15, Sep 15, Dec 15, Mar 15.</p>
    </Panel>
    <Panel title="Capital gains (STCG / LTCG) & sales to review">
      <div className="atlas-stat-grid">
        <div>Short-term gains (&le; 12m) <strong data-sensitive>{money(capGains.totalStcg)}</strong></div>
        <div>Long-term gains (&gt; 12m) <strong data-sensitive>{money(capGains.totalLtcg)}</strong></div>
      </div>
      <p className="muted">Portfolio sales appear here. Review their acquisition records and tax treatment separately.</p>
      <Table headers={["Date", "Instrument", "Sale proceeds"]}>{workspaceRows(ledger,"investmentEvents")
        .filter(event => event.type === "Sell" && financialYear(field(event,"date")) === year)
        .map(event => <tr key={field(event,"id")}><td>{field(event,"date")}</td><td>{field(workspaceRows(ledger,"holdings").find(x => x.id === event.assetId) ?? {},"name")}</td>
          <td data-sensitive>{money(Number(event.amount))}</td></tr>)}</Table>
    </Panel>
    {edit && <Editor title={"Tax inputs · " + yearLabel(year)} {...props} close={() => setEdit(false)} onSave={data => save(s => {
      const inputs = ["salary","interest","tds","deductions"].map(key => amount(data,key));
      if (inputs.some(number => number < 0)) throw Error("Enter non-negative tax inputs.");
      return putFinancialRecord(s,"tax",{id:"tax-"+year, year, salary:inputs[0], interest:inputs[1], tds:inputs[2], deductions:inputs[3],
        eligible:data.has("eligible"), evidence:value(data,"evidence"), ...(selected ? {evidenceId:selected.id} : {})});
    })}>
      {selected && <p className="editor-note">Review suggested values against {selected.name} before saving.</p>}
      <Input name="salary" label="Gross salary from Form 16 ₹" initial={suggestions?.salary ?? (facts.inputs.salary === undefined ? "" : facts.salary / 100)} />
      <Input name="interest" label="Total interest from statements / AIS ₹" initial={suggestions?.interest ?? facts.interest / 100} />
      <Input name="tds" label="Total TDS confirmed against Form 26AS ₹" initial={suggestions?.tds ?? (facts.inputs.tds === undefined ? "" : facts.tds / 100)} />
      <Input name="deductions" label="Confirmed old-regime deductions excluding standard deduction ₹" initial={(Number(facts.inputs.deductions) || 0) / 100} />
      <Input name="evidence" label="Evidence notes" initial={field(facts.inputs,"evidence")} maxLength={300} required={false} />
      <label className="checkbox"><input name="eligible" type="checkbox" defaultChecked={facts.inputs.eligible === true} />
        Resident, under 60, salary and regular interest only for this estimate</label>
    </Editor>}
  </div>;
}

export function InvestmentsView(props: FeatureProps & {openDocuments: () => void}) {
  const {ledger, month, asOf, save, busy, openDocuments} = props;
  const [edit, setEdit] = useState<{type: "holding" | "event" | "price"; item?: Row} | null>(null);
  const [priceMessage, setPriceMessage] = useState("");
  const [sheetUrl, setSheetUrl] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const summary = portfolio(ledger,asOf);
  const analytics = portfolioAnalytics(ledger, asOf);
  const priceAge = (date: string) => {
    const days = (Date.parse(asOf) - Date.parse(date)) / 86400000;
    return days === 0 ? "Today" : days === 1 ? "1 day ago" : days + " days ago";
  };
  const autoQuote = row(ledger.settings.marketQuotes).auto === true;
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => ref.current?.abort(), []);
  async function refresh() {
    const candidates = summary.positions.filter(item => item.quantity > 0 && ["Mutual fund","Equity","ETF"].includes(field(item.asset,"kind")) &&
      /^\d{1,10}$/.test(field(item.asset,"symbol"))).slice(0, 25);
    if (!candidates.length) {setPriceMessage("Add a public AMFI scheme code or Dhan instrument ID first.");return;}
    const request = new AbortController();
    ref.current = request;setRefreshing(true);setPriceMessage("");
    try {
      const result = await checkedJson<{
        quotes: {id: string; date: string; price: number; source: string}[];
        missing?: {id: string; reason: string}[];
        checkedAt?: string;
      }>(await cloudFetch("/v1/market/quotes", json({
        instruments: candidates.map((item,index) => ({id:String(index), kind:item.asset.kind, code:item.asset.symbol}))
      }, request.signal)));
      request.signal.throwIfAborted();
      const quotes = result.quotes.flatMap(quote => {
        const item = /^[0-9]{1,2}$/.test(quote.id) && candidates[Number(quote.id)];
        return item && validDate(quote.date) && quote.date <= asOf && Number.isSafeInteger(quote.price) && quote.price > 0 ?
          [{...quote,id:field(item.asset,"id")}] : [];
      });
      const saved = !quotes.length || await save(s => quotes.reduce((next, quote) => putFinancialRecord(next,"prices",{
        ...quote, id:quote.id + ":" + quote.date + ":" + quote.source, assetId:quote.id
      }),s));
      if (saved) {
        const reasons: Record<string, string> = {
          not_found: "No quote found", unavailable: "Provider unavailable", not_configured: "Provider not configured"
        };
        const missing = (result.missing ?? []).map(item => {
          const position = candidates[Number(item.id)];
          return position ? field(position.asset, "name") + " · " + (reasons[item.reason] || "Price unavailable") : "";
        }).filter(Boolean);
        const checked = result.checkedAt && Number.isFinite(Date.parse(result.checkedAt))
          ? " Checked " + new Date(result.checkedAt).toLocaleString("en-IN") + "." : "";
        setPriceMessage(quotes.length + " of " + candidates.length + " prices refreshed." + checked +
          (missing.length ? " " + missing.join(". ") + "." : "") +
          (quotes.length < candidates.length ? " Earlier prices retained." : ""));
      }
    } catch (error) {if (!request.signal.aborted) setPriceMessage(error instanceof Error ? error.message : "Market feed unavailable.");}
    finally {if (!request.signal.aborted) setRefreshing(false);}
  }
  const refreshOnOpen = useEffectEvent(() => {
    if (cloudConnected() && summary.positions.some(item => item.quantity > 0 && field(item.asset,"symbol") &&
        (!item.quote || field(item.quote,"date") < dayShift(asOf,-1)))) void refresh();
  });
  useEffect(() => {if(autoQuote) refreshOnOpen();}, [autoQuote]);
  return <div className="stack"><Panel title="Portfolio" subtitle={"Valuation as of " + asOf} action={<div className="button-row">
    <button onClick={openDocuments}><Icon name="file" /><span>Open statements</span></button><button onClick={() => setEdit({type:"holding"})} className="primary"><Icon name="plus" /><span>Add instrument</span></button></div>}>
    <div className="atlas-stat-grid"><div>Current cost basis <strong data-sensitive>{money(summary.invested)}</strong></div>
      <div>Market value of priced positions <strong data-sensitive>{money(summary.marketValue)}</strong></div>
      <div>Portfolio XIRR <strong>{analytics.portfolioXirrPct !== null ? `${analytics.portfolioXirrPct}%` : "Needs buy + valuation"}</strong></div>
      <div>Priced positions <strong>{summary.valuedCount} of {summary.positions.filter(pos => pos.quantity > 0).length}</strong></div></div>
    <p className="muted">Prices are dated. AMFI and optional Dhan data refresh shares only public instrument IDs. Dhan requires its own active data entitlement.</p>
    <div className="button-row"><button disabled={!cloudConfigured || refreshing || busy} onClick={() => void refresh()}><Icon name="refresh" /><span>Refresh market prices</span></button>
      {googleWorkspaceAvailable() && <button type="button" disabled={refreshing || busy} onClick={async () => {
        setRefreshing(true);setPriceMessage("");setSheetUrl("");
        try {
          const res = await exportLedgerToGoogleSheet(ledger, month, asOf, AbortSignal.timeout(45_000));
          setSheetUrl(res.spreadsheetUrl);
          setPriceMessage(`Portfolio exported to Google Sheets with GOOGLEFINANCE formulas (${res.email || "Google"}).`);
        } catch (error) {
          setPriceMessage(error instanceof Error ? error.message : "Could not export Google Sheet.");
        } finally {setRefreshing(false);}
      }}><Icon name="external" /><span>GOOGLEFINANCE Sheet</span></button>}
      <span role="status">{priceMessage || (!cloudConfigured ? "Market refresh requires a cloud deployment." : "")} {sheetUrl && <a href={sheetUrl} target="_blank" rel="noopener noreferrer">Open Sheet</a>}</span></div>
    <label className="checkbox"><input type="checkbox" disabled={busy || !cloudConfigured} checked={autoQuote}
      onChange={event => {const enabled = event.target.checked;
        void save(s => ({...s,settings:{...s.settings,marketQuotes:{...row(s.settings.marketQuotes),auto:enabled}}}));
      }} />Refresh dated prices when I open Investments while connected</label>
    <Table headers={["Instrument", "Units", "Cost basis", "Value and price date", "XIRR", "Realised P/L", "Dividends", "Actions"]}>
      {summary.positions.map(item => {
        const meta = analytics.positions.find(p => p.id === field(item.asset, "id"));
        const stale = (meta?.staleDays ?? 0) > 30;
        return <tr key={field(item.asset,"id")}><td><strong>{field(item.asset,"name")}</strong><br /><small>{field(item.asset,"kind")}</small>{item.invalid && <p>Review trade quantities.</p>}</td>
        <td data-sensitive>{item.quantity / unitsScale}</td><td data-sensitive>{money(item.cost)}</td><td data-sensitive>{item.worth === null ? "Price required" :
          <>{money(item.worth)}<br /><small>{field(item.quote!,"date")} · {priceAge(field(item.quote!,"date"))} {stale ? "⚠" : ""} · {field(item.quote!,"source")}</small></>}</td>
        <td>{meta?.xirrPct !== null && meta?.xirrPct !== undefined ? `${meta.xirrPct}%` : "—"}</td>
        <td data-sensitive>{money(item.realised)}</td><td data-sensitive>{money(item.dividends)}</td><td><div className="button-row">
          <button onClick={() => setEdit({type:"holding",item:item.asset})}>Edit</button>
          <button onClick={() => setEdit({type:"event",item:item.asset})}>Add activity</button>
          <button onClick={() => setEdit({type:"price",item:item.asset})}>{stale ? "Confirm value" : "Set price"}</button></div></td></tr>;
      })}</Table>
    {analytics.allocationDrift.length > 0 && <div className="section-gap">
      <h3>Allocation breakdown &amp; rebalance drift</h3>
      <Table headers={["Asset class", "Current value", "Actual share", "Target %", "Drift"]}>
        {analytics.allocationDrift.map(rowItem => <tr key={rowItem.kind}><td>{rowItem.kind}</td><td data-sensitive>{money(rowItem.value)}</td><td>{rowItem.actualPct}%</td><td>{rowItem.targetPct}%</td>
          <td>{rowItem.driftPct > 0 ? `+${rowItem.driftPct}% (Trim)` : rowItem.driftPct < 0 ? `${rowItem.driftPct}% (Add)` : "On target"}</td></tr>)}
      </Table>
    </div>}
    {!summary.positions.length && <p className="muted">Add an instrument and record purchases or an opening position.</p>}
  </Panel>
  {edit && <Editor title={edit.type === "holding" ? "Instrument" : edit.type === "event" ? "Investment activity" : "Dated price"} {...props}
    close={() => setEdit(null)} onSave={data => save(s => {
      const id = crypto.randomUUID();
      if (edit.type === "holding") return putFinancialRecord(s,"holdings",{id:edit.item?.id || id,
        name:value(data,"name"),kind:value(data,"kind"),symbol:value(data,"symbol")});
      const date = value(data,"date"), assetId = field(edit.item ?? {},"id"), paise = amount(data,"amount");
      if (!assetId || !validDate(date) || date > asOf || paise <= 0) throw Error("Choose a valid date and positive amount.");
      if (edit.type === "price") return putFinancialRecord(s,"prices",{id:assetId+":"+date+":manual",assetId,date,price:paise,source:"Manual"});
      const type = value(data,"type"), raw = value(data,"units");
      const units = type === "Dividend" ? 0 : /^\d{1,8}(?:\.\d{1,6})?$/.test(raw) ? Math.round(Number(raw) * unitsScale) : 0;
      if (type !== "Dividend" && (!units || !Number.isSafeInteger(units))) throw Error("Enter positive units with up to six decimals.");
      const next = putFinancialRecord(s,"investmentEvents",{id,assetId,date,amount:paise,units,type});
      if (portfolio(next,asOf).positions.find(pos => pos.asset.id === assetId)?.invalid) throw Error("The sale exceeds units available on that date.");
      return next;
    })}>
    {edit.type === "holding" ? <>
      <Input name="name" label="Instrument name" initial={field(edit.item ?? {},"name")} maxLength={100} />
      <Select name="kind" label="Asset type" initial={field(edit.item ?? {},"kind") || "Mutual fund"}
        options={["Mutual fund","Equity","ETF","Other"].map(name => ({id:name,name}))} />
      <Input name="symbol" label="AMFI, Dhan, or GOOGLEFINANCE ticker (e.g. NSE:HDFCBANK)" initial={field(edit.item ?? {},"symbol")} required={false} maxLength={24} />
    </> : <>
      <Input type="date" name="date" label="Date" initial={asOf} max={asOf} />
      {edit.type === "event" && <>
        <Select name="type" label="Activity" initial="Buy" options={["Buy","Sell","Dividend"].map(name => ({id:name,name}))} />
        <Input name="units" label="Units (leave blank for dividends)" required={false} />
      </>}
      <Input name="amount" label={edit.type === "price" ? "Price per unit ₹" : "Total amount including buy fees or net sale proceeds ₹"} />
    </>}
  </Editor>}
  <SchemeComparison {...props} />
  </div>;
}

function SchemeComparison(props: FeatureProps) {
  const {ledger,save,busy} = props;
  const [editor,setEditor] = useState<Row | null>(null);
  const schemes = workspaceRows(ledger,"schemes");
  return <Panel title="Compare investment schemes" action={<button onClick={() => setEditor({})}>Add scheme to compare</button>}>
    <p className="muted">Use the scheme factsheet to compare cost, risk, lock-in and fit for your goal.</p>
    <Table headers={["Scheme / goal","Riskometer","Expense ratio","Liquidity / horizon","Source","Actions"]}>
      {schemes.map(item => <tr key={field(item,"id")}><td><strong>{field(item,"name")}</strong><br />{field(item,"goal")}</td>
        <td>{field(item,"risk")}</td><td>{String(item.expense)}%</td><td>{field(item,"liquidity")} / {field(item,"horizon")}</td>
        <td>{field(item,"source").startsWith("https://") && <PublicSource url={field(item,"source")} title="Factsheet" />}</td>
        <td><div className="button-row"><button onClick={() => setEditor(item)}>Edit</button><button disabled={busy} onClick={() => void save(s => ({
          ...s,settings:{...s.settings,financialRecords:{...row(s.settings.financialRecords),schemes:workspaceRows(s,"schemes").filter(scheme => scheme.id !== item.id)}}
        }))}>Remove</button></div></td></tr>)}
    </Table>
    {editor && <Editor title="Scheme comparison" {...props} close={() => setEditor(null)} onSave={data => save(s => {
      const source = value(data,"source"), parsed = new URL(source);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw Error("Use a public HTTPS factsheet link.");
      const expense = Number(value(data,"expense"));
      if (!Number.isFinite(expense) || expense < 0 || expense > 100) throw Error("Enter the expense ratio as a percentage.");
      return putFinancialRecord(s,"schemes",{id:editor.id || crypto.randomUUID(),name:value(data,"name"),goal:value(data,"goal"),
        risk:value(data,"risk"),expense,liquidity:value(data,"liquidity"),horizon:value(data,"horizon"),source:parsed.href});
    })}>
      <Input name="name" label="Scheme name" initial={field(editor,"name")} maxLength={120} />
      <Input name="goal" label="Goal" initial={field(editor,"goal")} maxLength={100} />
      <Select name="risk" label="Published risk level" initial={field(editor,"risk") || "Unknown"}
        options={["Unknown","Low","Low to Moderate","Moderate","Moderately High","High","Very High"].map(name => ({name,id:name}))} />
      <Input name="expense" label="Expense ratio %" initial={Number(editor.expense) || 0} />
      <Input name="liquidity" label="Redemption or lock-in terms" initial={field(editor,"liquidity")} maxLength={120} />
      <Input name="horizon" label="Investment horizon" initial={field(editor,"horizon")} maxLength={100} />
      <Input name="source" label="Factsheet HTTPS link" initial={field(editor,"source")} maxLength={1000} />
    </Editor>}
  </Panel>;
}

export function VehiclesView(props: FeatureProps) {
  const {ledger, month, asOf, save, busy} = props;
  const [edit, setEdit] = useState<Row | null>(null);
  const [link, setLink] = useState<Row | null>(null);
  const [logFor, setLogFor] = useState<Row | null>(null);
  const [logClass, setLogClass] = useState<string>("Fuel or charging");
  const period = displayPeriod(ledger, month, asOf);
  const vehicles = workspaceRows(ledger, "vehicles");
  const loans = ledger.loans.filter(loan => field(loan, "id"));
  const spendAccounts = ledger.accounts;
  const allAnalytics = vehicles.map(v => ({
    vehicle: v,
    stats: vehicleAnalytics(ledger, field(v, "id"), period.start, period.end, asOf),
  }));

  return <div className="stack">
    {vehicles.length > 0 && <Stats items={[
      ["Tracked vehicles", vehicles.length],
      ["Period vehicle costs", allAnalytics.reduce((s, item) => s + item.stats.periodCost, 0)],
      ["Lifetime linked expenses", allAnalytics.reduce((s, item) => s + item.stats.lifetimeCost, 0)],
      ["Total ownership cost (with EMIs)", allAnalytics.reduce((s, item) => s + item.stats.tco, 0)],
    ]} />}
    <Panel title="Vehicle records" subtitle="Track mileage, running cost per km, PUC/service/insurance dates, and total ownership cost." action={<button className="primary" onClick={() => setEdit({})}><Icon name="plus" /><span>Add vehicle</span></button>}>
      {!vehicles.length && <p className="muted">Add a vehicle to track service dates, PUC expiry, fuel efficiency, and ownership expenses.</p>}
      <div className="account-grid">{allAnalytics.map(({vehicle, stats}) => {
        const reg = field(vehicle, "registrationNumber");
        const fuel = field(vehicle, "fuelType");
        const vKind = field(vehicle, "kind");
        const isEv = fuel === "EV" || vKind === "EV";
        return <article className="account stack" key={field(vehicle, "id")}>
          <div>
            <h3>{field(vehicle, "name")}</h3>
            <p className="muted">
              {[vKind, fuel, reg].filter(Boolean).join(" · ") || "Vehicle"}
              {" · "}{Number(vehicle.odometer || 0).toLocaleString("en-IN")} km
            </p>
          </div>
          <dl className="compact-details">
            <dt>Period costs</dt><dd data-sensitive>{money(stats.periodCost)}</dd>
            <dt>Lifetime TCO</dt><dd data-sensitive>{money(stats.tco)}{stats.linkedLoanEmiCost > 0 ? ` (incl. ${money(stats.linkedLoanEmiCost)} EMIs)` : ""}</dd>
            {stats.avgEfficiency !== null && <><dt>Avg efficiency</dt><dd>{stats.avgEfficiency} {stats.fuelUnit}</dd></>}
            {stats.runningCostPerKmMinor !== null && <><dt>Running cost</dt><dd data-sensitive>{money(stats.runningCostPerKmMinor)} / km</dd></>}
            {stats.serviceKmRemaining !== null && <><dt>Next service km</dt><dd>{stats.serviceKmRemaining <= 0 ? `Overdue by ${Math.abs(stats.serviceKmRemaining)} km` : `In ${stats.serviceKmRemaining.toLocaleString("en-IN")} km`}</dd></>}
          </dl>
          {stats.breakdown.length > 0 && <div className="atlas-cat-pills">
            {stats.breakdown.slice(0, 5).map(b => <span key={b.classification} className="atlas-cat-pill" data-sensitive>
              {b.classification}: {money(b.amount)}
            </span>)}
          </div>}
          <div className="stack">
            {([["service", "Service"], ["insurance", "Insurance"], ["puc", "PUC expiry"], ["registration", "Registration"]] as const)
              .map(([key, label]) => field(vehicle, key) && <p key={key} className="muted">{label} · {field(vehicle, key)}</p>)}
            {field(vehicle, "insurer") && <p className="muted">Insurer · {field(vehicle, "insurer")}{field(vehicle, "policyNumber") ? ` (${field(vehicle, "policyNumber")})` : ""}</p>}
            {field(vehicle, "loanId") && <p className="muted">Linked EMI · {field(loans.find(loan => loan.id === vehicle.loanId) ?? {}, "name")}</p>}
          </div>
          {stats.recentLinks.length > 0 && <details className="settings-disclosure">
            <summary>Recent linked expenses ({stats.recentLinks.length}) <Icon name="down" /></summary>
            <div className="atlas-security-list">
              {stats.recentLinks.slice(0, 8).map(item => <div key={item.transaction.id} className="atlas-security-subitem">
                <span>
                  {item.transaction.date} · <strong>{item.transaction.note || item.classification}</strong>
                  {Number(item.link.odometerKm) > 0 ? ` · ${Number(item.link.odometerKm).toLocaleString("en-IN")} km` : ""}
                  {Number(item.link.quantity) > 0 ? ` · ${item.link.quantity} ${field(item.link, "unit") || (isEv ? "kWh" : "L")}` : ""}
                </span>
                <span data-sensitive>{money(item.signedMinor)}</span>
              </div>)}
            </div>
          </details>}
          <div className="button-row">
            <button type="button" className="primary" disabled={busy || !spendAccounts.length} onClick={() => {setLogClass("Fuel or charging");setLogFor(vehicle);}}>
              <Icon name="plus" /><span>Log expense</span>
            </button>
            <button type="button" onClick={() => setLink(vehicle)}><Icon name="transfer" /><span>Link existing</span></button>
            <button type="button" onClick={() => setEdit(vehicle)}><Icon name="edit" /><span>Edit</span></button>
          </div>
        </article>;
      })}</div>
    </Panel>

    {edit && <Editor title="Vehicle details" {...props} close={() => setEdit(null)} onSave={data => save(s => putFinancialRecord(s, "vehicles", {
      id: edit.id || crypto.randomUUID(),
      name: value(data, "name"),
      kind: value(data, "kind"),
      fuelType: value(data, "fuelType"),
      registrationNumber: value(data, "registrationNumber").toUpperCase(),
      odometer: Number(value(data, "odometer") || 0),
      serviceIntervalKm: Number(value(data, "serviceIntervalKm") || 0),
      lastServiceOdometer: Number(value(data, "lastServiceOdometer") || 0),
      service: value(data, "service"),
      insurance: value(data, "insurance"),
      puc: value(data, "puc"),
      registration: value(data, "registration"),
      insurer: value(data, "insurer"),
      policyNumber: value(data, "policyNumber"),
      loanId: value(data, "loan"),
    }))}>
      <Input name="name" label="Vehicle name" initial={field(edit, "name")} maxLength={100} />
      <Select name="kind" label="Vehicle type" initial={field(edit, "kind") || "Car"}
        options={["Car", "Bike / Scooter", "EV", "Other"].map(v => ({id: v, name: v}))} />
      <Select name="fuelType" label="Fuel / powertrain" initial={field(edit, "fuelType") || "Petrol"}
        options={["Petrol", "Diesel", "EV", "CNG", "Hybrid"].map(v => ({id: v, name: v}))} />
      <Input name="registrationNumber" label="Registration plate (for email/bill matching)" initial={field(edit, "registrationNumber")} required={false} maxLength={20} />
      <Input name="odometer" label="Current odometer km" type="number" min={0} initial={Number(edit.odometer) || 0} />
      <Input name="serviceIntervalKm" label="Service interval km (optional)" type="number" min={0} initial={Number(edit.serviceIntervalKm) || 0} required={false} />
      <Input name="lastServiceOdometer" label="Last service odometer km" type="number" min={0} initial={Number(edit.lastServiceOdometer) || 0} required={false} />
      <Input name="service" label="Next service date" type="date" initial={field(edit, "service")} required={false} />
      <Input name="insurance" label="Insurance renewal" type="date" initial={field(edit, "insurance")} required={false} />
      <Input name="puc" label="PUC expiry date" type="date" initial={field(edit, "puc")} required={false} />
      <Input name="registration" label="Registration / RC renewal" type="date" initial={field(edit, "registration")} required={false} />
      <Input name="insurer" label="Motor insurer (optional)" initial={field(edit, "insurer")} required={false} maxLength={80} />
      <Input name="policyNumber" label="Insurance policy number (optional)" initial={field(edit, "policyNumber")} required={false} maxLength={60} />
      <Select name="loan" label="Linked EMI plan" required={false} initial={field(edit, "loanId")}
        options={loans.map(loan => ({id: field(loan, "id"), name: field(loan, "name") || "Loan"}))} />
    </Editor>}

    {logFor && (() => {
      const isEv = field(logFor, "fuelType") === "EV" || field(logFor, "kind") === "EV";
      const defaultCategory = logClass === "Insurance & PUC"
        ? (ledger.categories.expense.find(c => /insurance/i.test(c)) || ledger.categories.expense[0])
        : (ledger.categories.expense.find(c => /transport/i.test(c)) || ledger.categories.expense[0]);
      return <Editor title={`Log expense · ${field(logFor, "name")}`} {...props} submit="Save expense & link vehicle" close={() => setLogFor(null)} onSave={data => save(s => {
        const txId = crypto.randomUUID();
        const classification = value(data, "classification");
        const odo = Number(value(data, "odometerKm") || 0);
        const qty = Number(value(data, "quantity") || 0);
        const unit = isEv ? "kWh" : "L";
        const ref = value(data, "transactionRef").trim().slice(0, 80);
        const entry = {
          id: txId,
          type: "expense" as const,
          date: value(data, "date"),
          amount: amount(data, "amount"),
          accountId: value(data, "account"),
          category: value(data, "category"),
          note: value(data, "note") || `${field(logFor, "name")} · ${classification}`,
          paymentMode: value(data, "mode") || "Other",
          ...(ref ? {transactionRef: ref} : {}),
        };
        const updatedLedger = saveTransaction(s, entry, asOf);
        return linkTransactionToVehicle(updatedLedger, {
          transactionId: txId,
          vehicleId: field(logFor, "id"),
          classification,
          odometerKm: odo > 0 ? odo : undefined,
          quantity: qty > 0 ? qty : undefined,
          unit,
        });
      })}>
        <Input name="date" label="Date" type="date" initial={asOf} max={asOf} />
        <Select name="account" label="Paid from account / card" options={spendAccounts.map(a => ({id: a.id, name: a.name}))} />
        <label>Vehicle expense type<select name="classification" value={logClass} onChange={e => setLogClass(e.target.value)}>
          {vehicleExpenseClassifications.map(c => <option key={c} value={c}>{c}</option>)}
        </select></label>
        <Input name="amount" label="Amount ₹" />
        <Select name="category" label="Ledger budget category" key={logClass} initial={defaultCategory}
          options={ledger.categories.expense.map(c => ({id: c, name: c}))} />
        {logClass === "Fuel or charging" && <Input name="quantity" label={isEv ? "Energy charged (kWh, optional)" : "Fuel quantity (Litres, optional)"} type="number" step="0.01" min={0} required={false} />}
        <Input name="odometerKm" label="Odometer reading km (optional, enables ₹/km & mileage)" type="number" min={0} initial={Number(logFor.odometer) || 0} required={false} />
        <Select name="mode" label="Payment mode" initial="UPI" options={["UPI", "Credit card", "Auto-debit", "Bank transfer", "Cash", "Other"].map(m => ({id: m, name: m}))} />
        <Input name="note" label="Merchant / station / service notes" required={false} maxLength={200} placeholder="e.g. IOCL petrol, NHAI FASTag, periodic service" />
        <Input name="transactionRef" label="Transaction ID / UTR (optional)" required={false} maxLength={80} />
      </Editor>;
    })()}

    {link && <Editor title="Link a recorded vehicle expense" {...props} close={() => setLink(null)} onSave={data => save(s => linkTransactionToVehicle(s, {
      transactionId: value(data, "transaction"),
      vehicleId: field(link, "id"),
      classification: value(data, "classification"),
      odometerKm: Number(value(data, "odometerKm") || 0) || undefined,
      quantity: Number(value(data, "quantity") || 0) || undefined,
      unit: field(link, "fuelType") === "EV" || field(link, "kind") === "EV" ? "kWh" : "L",
    }))}>
      <Select name="transaction" label="Transaction" options={[...ledger.transactions].reverse().filter(t => ["expense", "refund"].includes(t.type)).slice(0, 250)
        .map(t => ({id: t.id, name: t.date + " · " + (t.note || t.category || "Transaction") + " · " + money(minor(t.amount))}))} />
      <Select name="classification" label="Ownership cost" initial="Fuel or charging" options={vehicleExpenseClassifications.map(name => ({id: name, name}))} />
      <Input name="odometerKm" label="Odometer km at transaction (optional)" type="number" min={0} required={false} />
      <Input name="quantity" label="Fuel / EV quantity L or kWh (optional)" type="number" step="0.01" min={0} required={false} />
    </Editor>}
  </div>;
}

type PolicyResult = {answer: string; sources: {title: string; url: string}[]; at?: string};
export function PolicyResearch({vaultKey, scope}: {vaultKey: CryptoKey; scope: string}) {
  const [publicInfo,setPublicInfo] = useState({insurer:"",product:"",uin:""});
  const [approved,setApproved] = useState(false);
  const [result,setResult] = useState<PolicyResult | null>(null);
  const [status,setStatus] = useState("");
  const [working,setWorking] = useState(false);
  const [evidenceId,setEvidenceId] = useState("");
  const documents = useDocumentIndex(scope,vaultKey).filter(document => document.kind === "Policy");
  const evidence = documents.find(document => document.id === evidenceId);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    void deviceRecord<PolicyResult>(scope,"policy-research",vaultKey).then(value => {if(active && value) setResult(value);}).catch(() => {});
    return () => {active=false;controller.current?.abort();};
  },[scope,vaultKey]);
  return <Panel title="Policy Research">
    <details className="atlas-secondary-task" open={Boolean(result)}>
      <summary><span>Search public insurer &amp; regulator wording</span><Icon name="down" className="atlas-summary-caret" /></summary>
      <p className="muted">Look up insurer and regulator documents using the public product name and optional IRDAI UIN. Compare the results with your own policy wording.</p>
      {documents.length > 0 && <label htmlFor="policy-evidence-select">Policy kept on this device<select id="policy-evidence-select" name="policyEvidenceId" value={evidenceId} onChange={event => {
        const id = event.target.value, document = documents.find(item => item.id === id);
        setEvidenceId(id);setApproved(false);
        const hints = document ? documentHints(document) : {insurer:"",product:"",uin:""};
        setPublicInfo({insurer:hints.insurer,product:hints.product,uin:hints.uin});
      }}><option value="">Enter public product details</option>
        {documents.map(document => <option value={document.id} key={document.id}>{document.name}</option>)}</select></label>}
      <form className="stack" onSubmit={async event => {
        event.preventDefault();
        if (!approved || working) return;
        const request = new AbortController();
        controller.current = request;setApproved(false);setWorking(true);setStatus("");
        try {
          const research = await checkedJson<PolicyResult>(await cloudFetch("/v1/ai/policy",json({id:crypto.randomUUID(),...publicInfo},request.signal)));
          request.signal.throwIfAborted();
          const dated = {...research, at:new Date().toISOString()};
          await deviceRecord(scope,"policy-research",vaultKey,dated);setResult(dated);
        } catch(error) {if(!request.signal.aborted) setStatus(error instanceof Error ? error.message : "Policy research failed.");}
        finally {if(!request.signal.aborted) setWorking(false);}
      }}><div className="filter-row">
        {([["insurer","Insurer"],["product","Public product name"],["uin","Public UIN (optional)"]] as const).map(([key,label]) =>
          <label key={key} htmlFor={"policy-" + key}>{label}<input id={"policy-" + key} name={key} value={publicInfo[key]} required={key !== "uin"} maxLength={key === "uin" ? 25 : 100}
            onChange={event => {setPublicInfo({...publicInfo,[key]:event.target.value});setApproved(false);}} /></label>)}
      </div><label className="checkbox" htmlFor="policy-search-consent"><input id="policy-search-consent" name="policySearchConsent" type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />
        Send these public product identifiers to Vertex AI and Google Search</label>
      <button className="primary" disabled={!cloudConfigured || working || !approved}>Search policy wording</button></form>
      {!cloudConfigured && <p className="muted">Configure cloud AI to enable research.</p>}
      {status && <p role="status">{status}</p>}
      {result && <article className="atlas-message"><h3>Latest research {result.at?.slice(0,10)}</h3><p>{result.answer}</p>
        <ul>{result.sources.filter(item => item.url.startsWith("https://")).map((item,index) =>
          <li key={index}><PublicSource url={item.url} title={item.title} /></li>)}</ul></article>}
      {evidence && <details><summary><span>Compare your policy wording</span><Icon name="down" className="atlas-summary-caret" /></summary><div className="atlas-document-preview" data-sensitive>
        {evidence.pages.map((text,index) => <div key={index}><strong>Page {index + 1}</strong><p>{text.slice(0,6000)}</p></div>)}
      </div></details>}
    </details>
  </Panel>;
}
