"use client";

import {useId, useMemo, useState, type ReactNode} from "react";
import {balance, dayShift, displayPeriod, field, kinds, latestStatement, minor, money as formatMoney, monthLabel, monthShift, reportPeriod, rows, statementAmounts, totals, type EntryKind, type Ledger} from "../lib/ledger";
import {budgetLimit, cardUsage, cashMetrics, netPosition, obligations, postedRows, sum} from "../lib/finance";
import {portfolio} from "../lib/assets";
import {widgetVisible, type View} from "../lib/navigation";
import {Icon, type IconName} from "./icons";
import {dateText} from "./feature-ui";

type Navigate = (view: View, target?: string) => void;
type HistoryPoint = {date: string; month: string; amount: number};

function HistoryChart({points, current, select}: {points: HistoryPoint[]; current: number; select: (index: number) => void}) {
  const fillId = useId();
  const low = Math.min(...points.map(point => point.amount));
  const high = Math.max(...points.map(point => point.amount));
  const padding = Math.max(1, (high - low) * .22);
  const plot = points.map((point, index) => ({
    x: (index + .5) / points.length * 720,
    y: high === low ? 64 : 118 - (point.amount - low + padding) / (high - low + padding * 2) * 108
  }));
  const line = plot.map(({x, y}, index) => `${index ? "L" : "M"}${x},${y}`).join(" ");
  const active = plot[current];
  return <div className="atlas-history">
    <div className="atlas-history-plot">
      <svg viewBox="0 0 720 126" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={fillId} x2="0" y2="1"><stop stopColor="#d4f998" stopOpacity=".32" /><stop offset="100%" stopColor="#d4f998" stopOpacity="0" /></linearGradient></defs>
        {[20,54,88,122].map(y => <line className="atlas-chart-guide" key={y} x1="0" x2="720" y1={y} y2={y} />)}
        <g className="atlas-chart-draw">
          <path d={`${line} L${plot.at(-1)!.x},126 L${plot[0].x},126 Z`} fill={`url(#${fillId})`} />
          <path className="atlas-chart-trace" d={line} />
          <line className="atlas-chart-marker" x1={active.x} x2={active.x} y1={active.y} y2="126" />
        </g>
      </svg>
      <span aria-hidden="true" className="atlas-chart-point" style={{left: active.x / 7.2 + "%", top: active.y / 1.26 + "%"}} />
      <div className="atlas-chart-hit" style={{gridTemplateColumns: `repeat(${points.length}, minmax(0,1fr))`}}>
        {points.map((point, index) => <button type="button" key={point.month} aria-label={monthLabel(point.month) + ", " + formatMoney(point.amount)}
          aria-pressed={index === current} onPointerEnter={event => {if (event.pointerType === "mouse") select(index);}}
          onFocus={() => select(index)} onClick={() => select(index)} />)}
      </div>
    </div>
    <div className="atlas-chart-labels" aria-hidden="true" style={{gridTemplateColumns: `repeat(${points.length}, minmax(0,1fr))`}}>
      {points.map((point, index) => <span key={point.month} data-active={index === current}>{points.length > 6 && index % 2 === 0 ? "" : monthLabel(point.month).split(" ")[0].slice(0,3)}</span>)}
    </div>
  </div>;
}

function Section({title, action, label, children}: {title: string; action?: () => void; label?: string; children: ReactNode}) {
  return <section className="atlas-stream"><header><h2>{title}</h2>{action && <button type="button" className="atlas-inline-link" onClick={action}>{label ?? "View all"}<Icon name="right" /></button>}</header>{children}</section>;
}

function Empty({icon, title, children}: {icon: IconName; title: string; children?: ReactNode}) {
  return <div className="atlas-blank"><span><Icon name={icon} /></span><div><strong>{title}</strong>{children && <p>{children}</p>}</div></div>;
}

function activityAmount(type: EntryKind, amount: number) {
  const effect = type === "expense" ? -amount : type === "income" || type === "refund" ? amount : 0;
  return (effect < 0 ? "−" : effect > 0 ? "+" : "") + formatMoney(Math.abs(amount));
}

export function Overview({ledger, month, asOf, privacy, navigate, attention, documentReview, onImport}: {
  ledger: Ledger; month: string; asOf: string; privacy: boolean; navigate: Navigate; attention: ReactNode; documentReview: ReactNode; onImport: () => void;
}) {
  const money = privacy ? () => "Hidden" : formatMoney;
  const [range, setRange] = useState(6);
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const period = displayPeriod(ledger, month, asOf);
  const cash = cashMetrics(ledger, month, asOf, period);
  const position = netPosition(ledger, asOf);
  const investments = portfolio(ledger, asOf);
  const worth = position.net + investments.marketValue;
  const unpriced = investments.positions.filter(item => item.quantity > 0 && item.worth === null).length;
  const hasHistory = ledger.accounts.length > 0 || investments.positions.length > 0;
  const history = useMemo(() => privacy || !hasHistory ? [] : Array.from({length: range}, (_, index) => {
    const month = monthShift(asOf.slice(0, 7), index - range + 1);
    const date = index === range - 1 ? asOf : dayShift(monthShift(month, 1) + "-01", -1);
    const recorded = sum(ledger.accounts.map(account => balance(ledger, account, date) * (account.type === "credit" ? -1 : 1)));
    return {date, month, amount: recorded + portfolio(ledger, date).marketValue};
  }), [ledger, asOf, range, privacy, hasHistory]);
  const historyIndex = pointIndex ?? history.length - 1;
  const selectedPoint = history[historyIndex];
  const actualPeriod = reportPeriod(ledger, month);
  const planned = sum(ledger.categories.expense.map(category => budgetLimit(ledger, month, category, asOf)));
  const spent = totals(ledger, actualPeriod.start, actualPeriod.end, asOf).spending;
  const activity = privacy ? [] : postedRows(ledger, period.start, period.end, asOf).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const upcoming = privacy ? [] : obligations(ledger, asOf, dayShift(asOf, 14), asOf).filter(item => item.impact !== "in").slice(0, 4);
  const goals = rows(ledger.goals).filter(goal => goal.active !== false).slice(0, 3);
  const cards = ledger.accounts.filter(account => account.type === "credit");
  const card = cards[cardIndex % Math.max(cards.length, 1)];
  const usage = card && cardUsage(ledger, card, asOf);
  const statement = card && latestStatement(ledger, card.id, asOf);
  const metrics: {label: string; value: number; target: View; icon: IconName; tone: string}[] = [
    {label: "Income", value: cash.income, target: "Transactions", icon: "income", tone: "green"},
    {label: "Spending", value: cash.spending, target: "Transactions", icon: "expense", tone: "rose"},
    {label: "Net savings", value: cash.savings, target: "Insights", icon: "wallet", tone: "violet"},
    {label: "Projected surplus", value: cash.projectedCashSurplus, target: "Payment calendar", icon: "activity", tone: "blue"}
  ];
  return <div className="atlas-overview">
    <div className="atlas-overview-main">
      <section className="balance-hero atlas-net-worth" aria-label="Known net worth">
        <div className="atlas-net-heading"><div><h2>Known net worth</h2><strong className="atlas-balance-total">{money(worth)}</strong><p>As of {dateText(asOf)}
          {!privacy && (position.unknown > 0 || unpriced > 0) && " · Some balances or prices are missing"}</p></div>
          {!privacy && history.length > 0 && widgetVisible(ledger, "cashFlow") && <div className="atlas-chart-range" aria-label="Balance history range">
            {[3,6,12].map(count => <button key={count} type="button" aria-label={count + "-month balance history"} aria-pressed={range === count}
              onClick={() => {setRange(count);setPointIndex(null);}}>{count}M</button>)}
          </div>}
        </div>
        {!privacy && widgetVisible(ledger, "cashFlow") && (selectedPoint ? <>
          <div className="atlas-chart-context"><span>Recorded balance history</span><strong>{monthLabel(selectedPoint.month)} <span>·</span> {money(selectedPoint.amount)}</strong></div>
          <HistoryChart key={range} points={history} current={historyIndex} select={setPointIndex} />
          <small className="atlas-chart-note">Bank, cash, cards and priced holdings</small>
        </> : <div className="atlas-history-empty">{!hasHistory && <span>Add an account or import a statement to start your balance history.</span>}</div>)}
        <div className="atlas-net-breakdown">
          <button onClick={() => navigate("Accounts")}><span>Cash & bank</span><strong>{money(position.cash)}</strong></button>
          <button onClick={() => navigate("Investments")}><span>Investments</span><strong>{money(investments.marketValue)}</strong></button>
          <button onClick={() => navigate("Debt & credit")}><span>Known debt</span><strong>{money(position.debt)}</strong></button>
        </div>
      </section>
      {widgetVisible(ledger, "kpiCards") && <div className="atlas-cycle" aria-label="Reporting period totals">
        {metrics.map(metric => <button key={metric.label} type="button" className="atlas-kpi" hidden={metric.target === "Payment calendar" && !widgetVisible(ledger, "upcomingBills")}
          onClick={() => navigate(metric.target)}><span className="atlas-stat-icon" data-tone={metric.tone}><Icon name={metric.icon} /></span><span><small>{metric.label}</small><strong>{money(metric.value)}</strong></span></button>)}
      </div>}
      {!privacy && widgetVisible(ledger, "recentActivity") && <Section title="Recent activity" action={() => navigate("Transactions")}>
        {activity.length ? <ul className="atlas-overview-list">{activity.map(item => <li key={item.id}>
          <button className="atlas-stream-row" onClick={() => navigate("Transactions")}>
            <span className="atlas-stat-icon" data-tone={item.type === "expense" ? "violet" : "green"}><Icon name={item.type === "expense" ? "expense" : item.type === "income" || item.type === "refund" ? "income" : "transfer"} /></span>
            <span><strong>{item.note || item.category || kinds[item.type]}</strong><small>{dateText(item.date)} · {item.category || kinds[item.type]}</small></span>
            <b>{activityAmount(item.type, item.signed)}</b>
          </button></li>)}</ul> : <Empty icon="transfer" title="No transactions in this period">Enter a transaction or import one from a statement.</Empty>}
      </Section>}
    </div>
    <div className="atlas-overview-side">
      {attention}
      {!privacy && <Section title="Coming up" action={() => navigate("Payment calendar")} label="Calendar">
        {upcoming.length ? <ul className="atlas-overview-list">{upcoming.map(item => <li key={item.id}><button className="atlas-stream-row"
          onClick={() => item.installment ? navigate("EMIs & recoveries") : item.cardId ? navigate("Card statements", item.cardId) : navigate("Payment calendar")}>
          <span className="atlas-stat-icon" data-tone="blue"><Icon name={item.cardId ? "card" : "calendar"} /></span>
          <span><strong>{item.name}</strong><small>{dateText(item.date)}{item.projected ? " · Estimated" : item.pending ? " · Pending" : ""}</small></span>
          <b>{money(item.amount)}</b>
        </button></li>)}</ul> : <Empty icon="calendar" title="Nothing due in the next 14 days" />}
      </Section>}
      {!privacy && <Section title="Statement inbox">
        <button className="atlas-stream-row atlas-inbox-link" onClick={onImport}><span className="atlas-stat-icon" data-tone="violet"><Icon name="file" /></span>
          <span><strong>Import bank or card statement</strong><small>Upload, review matches and confirm</small></span><Icon name="right" /></button>
        {documentReview}
      </Section>}
    </div>
    {!privacy && <div className="atlas-overview-extra">
      <Section title="Monthly budget" action={() => navigate("Monthly budget")} label="Review">
        {planned > 0 ? <div className="atlas-progress-list"><strong>{money(planned - spent)} remaining</strong>
          <progress max={100} value={Math.min(100, Math.max(0, spent / planned * 100))} aria-label="Monthly budget used" />
          <small>{money(spent)} spent of {money(planned)}</small></div> : <Empty icon="wallet" title="Set a monthly budget" />}
      </Section>
      {widgetVisible(ledger, "goals") && <Section title="Savings goals" action={() => navigate("Goals")}>
        {goals.length ? <ul className="atlas-overview-list atlas-progress-list">{goals.map(goal => <li key={field(goal, "id")}>
          <strong>{field(goal, "name")}</strong><progress max={Math.max(1, Number(goal.target))} value={Math.max(0, Number(goal.saved) || 0)} aria-label={field(goal, "name") + " progress"} />
          <small>{money(minor(Number(goal.saved) || 0))} saved</small></li>)}</ul> : <Empty icon="goals" title="Add a savings goal" />}
      </Section>}
      {widgetVisible(ledger, "cardBills") && <Section title="My cards" action={() => navigate("Accounts")}>
        {card ? <>
          <button className="atlas-mini-card" onClick={() => navigate("Card statements", card.id)}><span>{card.name}<Icon name="card" /></span>
            <strong>{money(balance(ledger, card, asOf))}</strong><small>{statement ? money(statementAmounts(ledger, statement, asOf).due) + " statement due" : usage?.limit ? (usage.utilization ?? 0).toFixed(1) + "% of limit used" : "View statements"}</small>
          </button>
          <div className="mini-card-controls"><button className="icon-button" disabled={cards.length < 2} onClick={() => setCardIndex((cardIndex + cards.length - 1) % cards.length)} aria-label="Previous card"><Icon name="left" /></button>
            <button className="icon-button" disabled={cards.length < 2} onClick={() => setCardIndex((cardIndex + 1) % cards.length)} aria-label="Next card"><Icon name="right" /></button></div>
        </> : <Empty icon="card" title="No cards added" />}
      </Section>}
    </div>}
  </div>;
}
