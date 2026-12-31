import {useState} from "react";
import {field, minor, money, monthLabel, row, rows} from "../lib/ledger";
import {cashMetrics, categoryActual, netWorthMetrics, settingsV6} from "../lib/finance";
import {csvEncode, download} from "../lib/files";
import {auditWorkbook} from "../lib/reports";
import {accountName, Panel, Stats, Table, type FeatureProps} from "./feature-ui";
import {exportLedgerToGoogleSheet, exportReportToGoogleDoc, googleWorkspaceAvailable} from "../lib/google-workspace";
import {Icon} from "./icons";

export function ReportView({ledger, month, asOf}: FeatureProps) {
  const [exportMessage, setExportMessage] = useState("");
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetUrl, setSheetUrl] = useState("");
  const cfg = settingsV6(ledger);
  const metrics = cashMetrics(ledger, month, asOf);
  const {position, worth, unpriced} = netWorthMetrics(ledger, asOf);
  return <div className="stack"><Panel title={"Finance Atlas · " + monthLabel(month)} subtitle={metrics.start + " to " + metrics.end}
    action={<button onClick={() => window.print()}><Icon name="print" /><span>Print monthly report</span></button>}>
    <Stats items={[["Income", metrics.income], ["Spending", metrics.spending], ["Net savings", metrics.savings], ["Known net worth", worth, "As of " + asOf]]} />
    <dl className="compact-details"><dt>Actual inflow</dt><dd>{money(metrics.inflow)}</dd><dt>Actual cash outflow</dt><dd>{money(metrics.outflow)}</dd>
      <dt>Expected outflow</dt><dd>{money(metrics.expectedOutflow)}</dd><dt>Projected cash surplus</dt><dd>{money(metrics.projectedCashSurplus)}</dd>
      <dt>Bank EMIs paid</dt><dd>{money(metrics.bankEmiPaid)}</dd><dt>Card EMIs posted</dt><dd>{money(metrics.cardEmiPosted)}</dd>
      <dt>Missing loan principal balances</dt><dd>{position.unknown}</dd>
      <dt>Holdings without prices</dt><dd>{unpriced}</dd></dl>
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
    <div className="atlas-report-exports">
    <Panel title="Exports & statements" subtitle="These downloads are unencrypted. Store them somewhere private.">
      <div className="atlas-export-cards">
        <button type="button" className="atlas-export-card" onClick={() => {
          try {download("Finance_Atlas_Audit_" + month + ".xlsx", auditWorkbook(ledger, month, asOf));setExportMessage("The workbook was generated locally.");}
          catch (error) {setExportMessage(error instanceof Error ? error.message : "Could not generate the workbook.");}
        }}><span className="atlas-settings-icon" data-tone="emerald"><Icon name="chart" /></span><div><strong>Export audit workbook XLSX</strong><small>Multi-sheet ledger workbook</small></div></button>
        <button type="button" className="atlas-export-card" onClick={() => {
          const m = metrics;
          download("Finance_Atlas_Report_" + month + ".csv", new Blob([csvEncode([["Period", m.start, m.end], ["Income", m.income / 100], ["Spending", m.spending / 100], ["Net savings", m.savings / 100],
            ["Actual cash outflow", m.outflow / 100], ["Expected cash outflow", m.expectedOutflow / 100], ["Category", "Planned", "Actual"],
            ...ledger.categories.expense.map(c => [c, row(row(ledger.budgets[month]).expense)[c] ?? 0, categoryActual(ledger, month, "expense", c, asOf) / 100])])], {type: "text/csv"}));
        }}><span className="atlas-settings-icon" data-tone="sky"><Icon name="file" /></span><div><strong>Download monthly report</strong><small>Period breakdown CSV</small></div></button>
        <button type="button" className="atlas-export-card" onClick={() => download("Finance_Atlas_Transactions.csv", new Blob([csvEncode([["ID", "Date", "Type", "Amount", "Account", "Destination", "Category", "Notes"],
          ...ledger.transactions.map(t => [t.id, t.date, t.type, t.amount, accountName(ledger, t.accountId), accountName(ledger, t.toId), t.category, t.note])])], {type: "text/csv"}))}>
          <span className="atlas-settings-icon" data-tone="amber"><Icon name="download" /></span><div><strong>Export transactions CSV</strong><small>All periods, including scheduled entries</small></div></button>
        <button type="button" className="atlas-export-card" onClick={() => download("Finance_Atlas_Audit.csv", new Blob([csvEncode([["When", "Change", "Revision"], ...rows(cfg.auditTrail).map(item => [item.at, item.changes, item.to])])], {type: "text/csv"}))}>
          <span className="atlas-settings-icon" data-tone="pink"><Icon name="shield" /></span><div><strong>Export audit log</strong><small>Revision history CSV</small></div></button>
        {googleWorkspaceAvailable() && <button type="button" className="atlas-export-card" disabled={sheetBusy} onClick={async () => {
          setSheetBusy(true);setExportMessage("");setSheetUrl("");
          try {
            const res = await exportLedgerToGoogleSheet(ledger, month, asOf, AbortSignal.timeout(45_000));
            setSheetUrl(res.spreadsheetUrl);
            setExportMessage(`Exported to Google Sheets (${res.email || "Google"}).`);
          } catch (error) {
            setExportMessage(error instanceof Error ? error.message : "Could not export to Google Sheets.");
          } finally {setSheetBusy(false);}
        }}><span className="atlas-settings-icon" data-tone="emerald"><Icon name="external" /></span><div><strong>{sheetBusy ? "Creating Sheet…" : "Export to Google Sheets"}</strong><small>Summary, transactions &amp; GOOGLEFINANCE</small></div></button>}
        {googleWorkspaceAvailable() && <GoogleDocsExportCard ledger={ledger} month={month} asOf={asOf} onStatus={(msg, url) => {setExportMessage(msg);if (url) setSheetUrl(url);}} />}
      </div>
      {exportMessage && <p className="muted" role="status">{exportMessage} {sheetUrl && <a href={sheetUrl} target="_blank" rel="noopener noreferrer">{sheetUrl.includes("/document/") ? "Open Google Doc" : "Open Google Sheet"}</a>}</p>}
      <Table headers={["When", "Change"]}>{rows(cfg.auditTrail).slice(-15).reverse().map((item, i) => <tr key={field(item, "id") || i}><td>{field(item, "at")}</td><td>{field(item, "changes")}</td></tr>)}</Table>
    </Panel>
    </div>
  </div>;
}

function GoogleDocsExportCard({ledger, month, asOf, onStatus}: {
  ledger: FeatureProps["ledger"];
  month: string;
  asOf: string;
  onStatus: (message: string, url?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className="atlas-export-card" disabled={busy} onClick={async () => {
    setBusy(true);
    onStatus("", "");
    try {
      const res = await exportReportToGoogleDoc(ledger, month, asOf, AbortSignal.timeout(45_000));
      onStatus(`Exported report to Google Docs (${res.email || "Google"}).`, res.documentUrl);
    } catch (error) {
      onStatus(error instanceof Error ? error.message : "Could not export to Google Docs.");
    } finally {setBusy(false);}
  }}><span className="atlas-settings-icon" data-tone="sky"><Icon name="file" /></span><div><strong>{busy ? "Creating Doc…" : "Export to Google Docs"}</strong><small>Monthly financial health &amp; tax report</small></div></button>;
}
