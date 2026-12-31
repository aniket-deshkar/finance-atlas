"use client";

import { useMemo, useState } from "react";
import { money, type Ledger } from "../lib/ledger";
import type { AssistantWidget, SpendTimelineWidget, CategoryBreakdownWidget } from "../lib/assistant-widgets";
import { SpendMapPanel } from "./spend-map";
import { StatusBadge } from "./components-21st";
import { Icon } from "./icons";

function SpendTimelineWidgetView({
  widget,
  ledger,
}: {
  widget: SpendTimelineWidget;
  ledger: Ledger;
}) {
  const [cityFilter, setCityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [showMap, setShowMap] = useState(widget.mappedCount > 0);

  const matchedEntries = useMemo(() => {
    const idSet = new Set(widget.entryIds);
    return ledger.transactions.filter(t => {
      if (!idSet.has(t.id)) return false;
      if (cityFilter && (t.location?.city || "") !== cityFilter) return false;
      if (categoryFilter && (t.category || t.type) !== categoryFilter) return false;
      return true;
    });
  }, [ledger.transactions, widget.entryIds, cityFilter, categoryFilter]);

  const visibleDays = useMemo(() => {
    return widget.days
      .map(day => {
        const items = day.items.filter(item =>
          (!cityFilter || (item.city || "") === cityFilter) &&
          (!categoryFilter || item.category === categoryFilter)
        );
        return {
          ...day,
          items,
          totalSpentMinor: items.filter(i => i.type === "expense").reduce((s, i) => s + i.amountMinor, 0),
        };
      })
      .filter(d => d.items.length > 0);
  }, [widget.days, cityFilter, categoryFilter]);

  if (!widget.entryCount) {
    return <div className="atlas-gen-card">
      <div className="atlas-gen-card-head"><Icon name="calendar" /><span>{widget.title}</span></div>
      <p className="muted">No matching transactions found yet for this timeline filter. Tag transactions with a collection (e.g. <code>#europe</code>) or pin places via Maps to populate it automatically.</p>
    </div>;
  }

  const maxDaySpend = Math.max(1, ...visibleDays.map(d => d.totalSpentMinor));

  return <div className="atlas-gen-card stack">
    <div className="atlas-gen-card-head">
      <Icon name="activity" />
      <span>{widget.title}</span>
      <StatusBadge tone="info" dot>{widget.subtitle}</StatusBadge>
    </div>

    <div className="atlas-gen-metrics">
      <div className="atlas-gen-metric-row">
        <span className="atlas-gen-key">Total spent</span>
        <strong className="atlas-gen-val">{money(widget.totalSpentMinor)}</strong>
      </div>
      <div className="atlas-gen-metric-row">
        <span className="atlas-gen-key">Timeline span</span>
        <strong className="atlas-gen-val">{widget.days.length} {widget.days.length === 1 ? "day" : "days"}{widget.cities.length ? ` · ${widget.cities.length} ${widget.cities.length === 1 ? "city" : "cities"}` : ""}</strong>
      </div>
      {widget.mappedCount > 0 && <div className="atlas-gen-metric-row">
        <span className="atlas-gen-key">Mapped stops</span>
        <strong className="atlas-gen-val">{widget.mappedCount} pin(s)</strong>
      </div>}
    </div>

    {(widget.cities.length > 0 || widget.categories.length > 1) && <div className="button-row">
      {widget.cities.length > 0 && <select aria-label="Filter timeline by city" value={cityFilter} onChange={e => setCityFilter(e.target.value)}>
        <option value="">All cities ({widget.cities.length})</option>
        {widget.cities.map(c => <option key={c} value={c}>{c}</option>)}
      </select>}
      {widget.categories.length > 1 && <select aria-label="Filter timeline by category" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
        <option value="">All categories</option>
        {widget.categories.map(c => <option key={c.name} value={c.name}>{c.name} ({money(c.amountMinor)})</option>)}
      </select>}
      {widget.mappedCount > 0 && <button type="button" onClick={() => setShowMap(v => !v)}>
        <Icon name="compass" /><span>{showMap ? "Hide map" : "Show map & route"}</span>
      </button>}
    </div>}

    {showMap && widget.mappedCount > 0 && (
      <SpendMapPanel ledger={ledger} entries={matchedEntries} defaultOpen title="Timeline route & map" />
    )}

    <div className="daily-timeline">
      {visibleDays.map(day => <section key={day.date} className="timeline-day">
        <header className="atlas-gen-metric-row">
          <strong>{day.date}{day.cities.length ? ` · ${day.cities.join(" → ")}` : ""}</strong>
          <span>{money(day.totalSpentMinor)}</span>
        </header>
        <div style={{height: "4px", borderRadius: "4px", background: "var(--surface-muted, rgba(128,128,128,.2))", marginBottom: "6px"}}>
          <div style={{height: "100%", borderRadius: "4px", width: `${Math.max(4, Math.round((day.totalSpentMinor / maxDaySpend) * 100))}%`, background: "var(--accent, #0ea5e9)"}} />
        </div>
        <div>
          {day.items.map(item => <article key={item.id} className="timeline-event">
            <span className="timeline-dot" />
            <div className="atlas-gen-metric-row" style={{width: "100%"}}>
              <span>
                <strong>{item.placeLabel || item.note}</strong>
                <small className="muted"> · {item.category} · {item.accountName}{item.collection ? ` · #${item.collection}` : ""}</small>
              </span>
              <strong>{item.type === "income" || item.type === "refund" ? "+" : ""}{money(item.amountMinor)}</strong>
            </div>
          </article>)}
        </div>
      </section>)}
    </div>
  </div>;
}

function CategoryBreakdownWidgetView({widget}: {widget: CategoryBreakdownWidget}) {
  return <div className="atlas-gen-card stack">
    <div className="atlas-gen-card-head">
      <Icon name="chart" />
      <span>{widget.title}</span>
      <StatusBadge tone="info" dot>{widget.subtitle}</StatusBadge>
    </div>
    <div className="atlas-gen-metrics">
      <div className="atlas-gen-metric-row">
        <span className="atlas-gen-key">Total</span>
        <strong className="atlas-gen-val">{money(widget.totalMinor)}</strong>
      </div>
      {widget.items.map(item => <div key={item.category} className="stack" style={{gap: "4px"}}>
        <div className="atlas-gen-metric-row">
          <span className="atlas-gen-key">{item.category} ({item.count})</span>
          <strong className="atlas-gen-val">{money(item.amountMinor)} ({item.pct}%)</strong>
        </div>
        <div style={{height: "6px", borderRadius: "4px", background: "var(--surface-muted, rgba(128,128,128,.2))"}}>
          <div style={{height: "100%", borderRadius: "4px", width: `${Math.min(100, item.pct)}%`, background: "var(--green, #10b981)"}} />
        </div>
      </div>)}
    </div>
  </div>;
}

export function AgUiWidgetRenderer({widget, ledger}: {widget: AssistantWidget; ledger: Ledger}) {
  if (widget.kind === "spend-timeline") {
    return <SpendTimelineWidgetView widget={widget} ledger={ledger} />;
  }
  return <CategoryBreakdownWidgetView widget={widget} />;
}
