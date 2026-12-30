"use client";

import {AnimatePresence, motion, useReducedMotion} from "motion/react";
import {useId, useMemo, useState, type CSSProperties, type ReactNode} from "react";
import {balance, dayShift, displayPeriod, field, kinds, latestStatement, minor, money as formatMoney, monthLabel, monthShift, reportPeriod, row, rows, statementAmounts, totals, type EntryKind, type Ledger} from "../lib/ledger";
import {budgetLimit, cardUsage, cashMetrics, categoryActual, netWorthMetrics, paymentCoverage, sum} from "../lib/finance";
import {anomalyFeed, portfolioAnalytics, reconciliationAge, subscriptionInsights} from "../lib/intelligence";
import {localAnswer} from "../lib/assistant";
import {assistantFact} from "../lib/assistant";
import {institutionFor} from "../lib/brands";
import {portfolio} from "../lib/assets";
import {widgetVisible, type View} from "../lib/navigation";
import {AnimatedBar, StaggerTile} from "./motion-primitives";
import {SlidingNumber, SlidingTabs, SpotlightSurface, StatusBadge} from "./components-21st";
import {CardNetworkBadge, InstitutionMark} from "./accounts";
import {AtlasEditionsLogo, EditionsOrbCanvas} from "./editions-scene";
import {Icon, type IconName} from "./icons";
import {dateText} from "./feature-ui";

type Navigate = (view: View, target?: string) => void;
type HistoryPoint = {date: string; month: string; amount: number};
type RailTab = "schedule" | "cards";
type AnalyticsTab = "cashflow" | "categories" | "accounts";
const CATEGORY_PALETTE = ["var(--green)", "#0284c7", "#8b5cf6", "#d97706", "#e11d48", "var(--muted)"];

function HistoryChart({points, current, select, reduced}: {points: HistoryPoint[]; current: number; select: (index: number) => void; reduced: boolean}) {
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
        <defs><linearGradient id={fillId} x2="0" y2="1"><stop stopColor="#a6e2c9" stopOpacity=".24" /><stop offset="100%" stopColor="#a6e2c9" stopOpacity="0" /></linearGradient></defs>
        {[20, 54, 88, 122].map(y => <line className="atlas-chart-guide" key={y} x1="0" x2="720" y1={y} y2={y} />)}
        <g className="atlas-chart-draw">
          <motion.path
            d={`${line} L${plot.at(-1)!.x},126 L${plot[0].x},126 Z`}
            fill={`url(#${fillId})`}
            initial={reduced ? false : {opacity: 0}}
            animate={{opacity: 1}}
            transition={reduced ? {duration: 0} : {duration: 0.45, delay: 0.1}}
          />
          <motion.path
            className="atlas-chart-trace"
            d={line}
            initial={reduced ? false : {pathLength: 0, opacity: 0.4}}
            animate={{pathLength: 1, opacity: 1}}
            transition={reduced ? {duration: 0} : {duration: 0.72, ease: [0.22, 1, 0.36, 1]}}
          />
        </g>
        {active && <>
          <line className="atlas-chart-marker" x1={active.x} x2={active.x} y1={10} y2="122" />
          <line className="atlas-chart-marker is-horizontal" x1="0" x2="720" y1={active.y} y2={active.y} />
        </>}
      </svg>
      {active && <span className="atlas-chart-point" aria-hidden="true" style={{left: `${active.x / 720 * 100}%`, top: `${active.y / 126 * 100}%`}} />}
      <div className="atlas-chart-hit" style={{gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))`}}>
        {points.map((point, index) => <button key={point.month} type="button" aria-label={`${monthLabel(point.month)}: ${formatMoney(point.amount)}`}
          aria-pressed={index === current} onPointerEnter={event => {if (event.pointerType === "mouse") select(index);}}
          onFocus={() => select(index)} onClick={() => select(index)} />)}
      </div>
    </div>
    <div className="atlas-chart-labels" style={{gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))`}}>
      {points.map((point, index) => <span key={point.month} data-active={index === current}>{points.length <= 6 || index === 0 || index === points.length - 1 || index % 2 === 0 ? monthLabel(point.month).slice(0, 3) : ""}</span>)}
    </div>
  </div>;
}

function Section({title, action, label, className = "", children}: {title: string; action?: () => void; label?: string; className?: string; children: ReactNode}) {
  return <section className={"atlas-stream " + className}><header><h2>{title}</h2>{action && <button type="button" className="atlas-inline-link" onClick={action}>{label ?? "View all"}<Icon name="right" /></button>}</header>{children}</section>;
}

function Empty({icon, tone = "indigo", title, children}: {icon: IconName; tone?: string; title: string; children?: ReactNode}) {
  return <div className="atlas-blank"><span data-tone={tone}><Icon name={icon} /></span><div><strong>{title}</strong>{children && <p>{children}</p>}</div></div>;
}

function activityAmount(type: EntryKind, amount: number) {
  const effect = type === "expense" ? -amount : type === "income" || type === "refund" ? amount : 0;
  return (effect < 0 ? "−" : effect > 0 ? "+" : "") + formatMoney(Math.abs(amount));
}

function entryIcon(type: EntryKind): IconName {
  if (type === "income") return "income";
  if (type === "refund") return "refresh";
  if (type === "transfer") return "transfer";
  if (type === "cardPayment") return "card";
  return "expense";
}

export function Overview({ledger, month, asOf, privacy, navigate, attention, documentReview, onImport, onSetup, onRestore, firstRun}: {
  ledger: Ledger; month: string; asOf: string; privacy: boolean; navigate: Navigate; attention: (node: HTMLDivElement | null) => void; documentReview: ReactNode; onImport: () => void; onSetup: () => void; onRestore?: () => void; firstRun: boolean;
}) {
  const money = privacy ? () => "Hidden" : formatMoney;
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [range, setRange] = useState<"3" | "6" | "12">("6");
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [railTab, setRailTab] = useState<RailTab>("schedule");
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>("cashflow");
  const [activeFlowIdx, setActiveFlowIdx] = useState(5);
  const rangeCount = Number(range);
  const period = displayPeriod(ledger, month, asOf);
  const cash = useMemo(() => cashMetrics(ledger, month, asOf, displayPeriod(ledger, month, asOf)), [ledger, month, asOf]);
  const {position, investments, worth, complete} = useMemo(() => netWorthMetrics(ledger, asOf), [ledger, asOf]);
  const hasHistory = ledger.accounts.length > 0 || investments.positions.length > 0;
  const history = useMemo(() => privacy || !hasHistory ? [] : Array.from({length: rangeCount}, (_, index) => {
    const m = monthShift(asOf.slice(0, 7), index - rangeCount + 1);
    const date = index === rangeCount - 1 ? asOf : dayShift(monthShift(m, 1) + "-01", -1);
    const recorded = sum(ledger.accounts.map(account => balance(ledger, account, date) * (account.type === "credit" ? -1 : 1)));
    return {date, month: m, amount: recorded + portfolio(ledger, date).marketValue};
  }), [ledger, asOf, rangeCount, privacy, hasHistory]);
  const historyIndex = pointIndex ?? history.length - 1;
  const selectedPoint = history[historyIndex];
  const actualPeriod = reportPeriod(ledger, month);
  const planned = useMemo(() => sum(ledger.categories.expense.map(category => budgetLimit(ledger, month, category, asOf))), [ledger, month, asOf]);
  const spent = useMemo(() => totals(ledger, actualPeriod.start, actualPeriod.end, asOf).spending, [ledger, actualPeriod.start, actualPeriod.end, asOf]);
  const activity = useMemo(() => privacy ? [] : cash.posted.toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 6), [privacy, cash.posted]);
  const schedule = useMemo(() => paymentCoverage(ledger, asOf, position.cash), [ledger, asOf, position.cash]);
  const [expandedSchedule, setExpandedSchedule] = useState(false);
  const upcoming = expandedSchedule ? schedule.payments : schedule.payments.slice(0, 4);
  const goals = rows(ledger.goals).filter(goal => goal.active !== false).slice(0, 3);
  const cards = ledger.accounts.filter(account => account.type === "credit");
  const card = cards[cardIndex % Math.max(cards.length, 1)];
  const usage = card && cardUsage(ledger, card, asOf);
  const statement = card && latestStatement(ledger, card.id, asOf);
  const savingsRate = cash.income > 0 ? Math.round((cash.savings / cash.income) * 100) : null;
  const metrics: {label: string; note: string; value: number; target: View; icon: IconName; tone: string}[] = [
    {label: "Income", note: "Period inflow", value: cash.income, target: "Transactions", icon: "income", tone: "emerald"},
    {label: "Spending", note: "Recorded outflow", value: cash.spending, target: "Transactions", icon: "expense", tone: "rose"},
    {label: "Net savings", note: !privacy && savingsRate !== null ? `${savingsRate}% of income` : "Net retained", value: cash.savings, target: "Insights", icon: "wallet", tone: privacy || cash.savings >= 0 ? "sky" : "amber"},
    {label: "Projected surplus", note: dateText(period.start) + " – " + dateText(period.end), value: cash.projectedCashSurplus, target: "Payment calendar", icon: "activity", tone: "violet"}
  ];

  const cashAmt = Math.max(0, position.cash), invAmt = Math.max(0, investments.marketValue), debtAmt = Math.max(0, position.debt);
  const totalVol = cashAmt + invAmt + debtAmt;
  const netDelta = history.length >= 2 ? history[history.length - 1].amount - history[0].amount : 0;
  const netDeltaBase = history.length >= 2 ? Math.abs(history[0].amount) : 0;
  const netDeltaPct = netDeltaBase > 0 ? ((netDelta / netDeltaBase) * 100) : null;

  const cashflowSeries = useMemo(() => {
    if (privacy) return [];
    return Array.from({length: 6}, (_, index) => {
      const m = monthShift(month, index - 5);
      const p = reportPeriod(ledger, m);
      const t = totals(ledger, p.start, p.end, asOf);
      return {month: m, label: monthLabel(m).slice(0, 3), income: t.income, spending: t.spending, net: t.savings};
    });
  }, [ledger, month, asOf, privacy]);
  const maxFlow = Math.max(1, ...cashflowSeries.flatMap(d => [d.income, d.spending]));
  const selectedFlow = cashflowSeries[activeFlowIdx] ?? cashflowSeries[cashflowSeries.length - 1];

  const categoryBreakdown = useMemo(() => {
    if (privacy) return [];
    const items = ledger.categories.expense
      .map(name => ({
        name,
        actual: Math.max(0, categoryActual(ledger, month, "expense", name, asOf)),
        limit: Math.max(0, budgetLimit(ledger, month, name, asOf))
      }))
      .filter(item => item.actual > 0 || item.limit > 0)
      .sort((a, b) => (b.actual - a.actual) || (b.limit - a.limit));
    const totalActual = Math.max(1, sum(items.map(i => i.actual)));
    const top = items.slice(0, 5);
    const restActual = sum(items.slice(5).map(i => i.actual));
    const restLimit = sum(items.slice(5).map(i => i.limit));
    const merged = restActual > 0 || restLimit > 0 ? [...top, {name: "Other", actual: restActual, limit: restLimit}] : top;
    return merged.map((item, idx) => ({
      ...item,
      share: Math.round((item.actual / totalActual) * 100),
      color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]
    }));
  }, [ledger, month, asOf, privacy]);
  const hasCategorySpend = categoryBreakdown.some(item => item.actual > 0);

  const accountBars = useMemo(() => {
    if (privacy) return [];
    const items: {id: string; name: string; type: "bank" | "credit" | "cash" | "investment"; amount: number; utilization: number | null; limit: number}[] = ledger.accounts.map(acc => {
      const bal = balance(ledger, acc, asOf);
      const usageInfo = acc.type === "credit" ? cardUsage(ledger, acc, asOf) : null;
      return {
        id: acc.id,
        name: acc.name,
        type: acc.type,
        amount: bal,
        utilization: usageInfo?.utilization ?? null,
        limit: usageInfo?.limit ?? 0
      };
    });
    if (investments.marketValue > 0) {
      items.push({id: "investments-total", name: "Investment portfolio", type: "investment", amount: investments.marketValue, utilization: null, limit: 0});
    }
    return items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  }, [ledger, asOf, investments.marketValue, privacy]);
  const maxAccountAmt = Math.max(1, ...accountBars.map(a => Math.abs(a.amount)));
  const runwayCoverage = schedule.coverage ?? 0;
  const miniWeek = useMemo(() => privacy ? [] : Array.from({length: 7}, (_, i) => {
    const d = dayShift(asOf, i);
    const items = schedule.payments.filter(p => p.date === d);
    return {date: d, label: new Intl.DateTimeFormat("en-IN", {weekday: "short", timeZone: "UTC"}).format(new Date(d + "T12:00:00Z")), day: Number(d.slice(8)), count: items.length, due: sum(items.map(x => x.amount))};
  }), [schedule.payments, asOf, privacy]);
  const subAlerts = useMemo(() => privacy ? [] : subscriptionInsights(ledger, asOf).filter(s => s.priceDelta > 0 || s.mandateStatus !== "none" && s.mandateStatus !== "active"), [ledger, asOf, privacy]);
  const anomalies = useMemo(() => privacy ? [] : anomalyFeed(ledger, month, asOf).slice(0, 4), [ledger, month, asOf, privacy]);
  const staleAccounts = useMemo(() => privacy ? [] : ledger.accounts.map(a => ({account: a, age: reconciliationAge(ledger, a, asOf)})).filter(x => x.age.tone !== "fresh"), [ledger, asOf, privacy]);
  const staleInvestments = useMemo(() => privacy ? [] : portfolioAnalytics(ledger, asOf).positions.filter(p => p.staleDays > 30), [ledger, asOf, privacy]);
  const savedQuestions = useMemo(() => {
    const userSaved = rows(row(ledger.settings.dailyV6).savedQuestions).map(q => field(q, "text")).filter(Boolean);
    return userSaved.length ? userSaved : ["What are my savings?", "Am I within my budget?", "What payments are coming up?"];
  }, [ledger.settings.dailyV6]);
  const [shortcutAnswer, setShortcutAnswer] = useState<{question: string; answer: string} | null>(null);
  function answerShortcut(q: string) {
    const ov = assistantFact(ledger, "Overview", "overview", month, asOf);
    const bud = assistantFact(ledger, "Monthly budget", "budgets", month, asOf);
    const cal = assistantFact(ledger, "Payment calendar", "calendar", month, asOf);
    const facts = [ov, bud, cal].filter((f): f is NonNullable<typeof f> => Boolean(f));
    const reply = localAnswer(q, facts);
    setShortcutAnswer({question: q, answer: reply.answer});
  }
  if (!privacy && firstRun) {
    return <div className="atlas-first-run">
      <section className="atlas-start">
        <Icon name="compass" />
        <h2>Start with a balance</h2>
        <p>Add your bank, cash or card account. Your balance and upcoming payments will appear here.</p>
        <div className="button-row">
          <button className="primary" onClick={onSetup}><Icon name="plus" />Set up an account</button>
          {onRestore && <button onClick={onRestore}><Icon name="file" />Restore a backup</button>}
        </div>
      </section>
      <div className="atlas-brief-slot" ref={attention} />
      {documentReview}
    </div>;
  }

  return <div className="atlas-overview atlas-21-overview">
    <div className="atlas-overview-main">
      <div className="atlas-overview-top">
        <StaggerTile index={0} reduced={reduced}>
        <SpotlightSurface className="balance-hero atlas-net-worth" reduced={reduced} label="Known net worth">
          <div className="atlas-net-heading">
            <div>
              <div className="atlas-21-hero-kicker">
                <AtlasEditionsLogo size="sm" />
                <h2>Known net worth</h2>
              </div>
              <strong className="atlas-balance-total">{privacy ? "Hidden" : <SlidingNumber value={worth} format={formatMoney} reduced={reduced} />}</strong>
              <p>As of {dateText(asOf)}{!privacy && !complete && " · Some balances or prices are missing"}</p>
            </div>
            {!privacy && history.length > 0 && widgetVisible(ledger, "cashFlow") && (
              <SlidingTabs
                variant="hero"
                label="Balance history range"
                value={range}
                reduced={reduced}
                onChange={next => {setRange(next); setPointIndex(null);}}
                items={[
                  {id: "3", label: "3M", ariaLabel: "3-month balance history"},
                  {id: "6", label: "6M", ariaLabel: "6-month balance history"},
                  {id: "12", label: "12M", ariaLabel: "12-month balance history"}
                ]}
              />
            )}
          </div>
          {!privacy && widgetVisible(ledger, "cashFlow") && (selectedPoint ? <>
            <div className="atlas-chart-context"><span>Accounts &amp; investments</span>
                {!privacy && history.length >= 2 && (
                  <StatusBadge tone={netDelta >= 0 ? "success" : "critical"} dot>
                    {(netDelta >= 0 ? "+" : "−") + formatMoney(Math.abs(netDelta))}
                    {netDeltaPct !== null ? ` (${netDelta >= 0 ? "+" : ""}${netDeltaPct.toFixed(1)}%)` : ""} · {range}M
                  </StatusBadge>
                )}
              <strong>{monthLabel(selectedPoint.month)} · {money(selectedPoint.amount)}</strong></div>
            <HistoryChart key={range} points={history} current={historyIndex} select={setPointIndex} reduced={reduced} />
          </> : <div className="atlas-history-empty"><span>{!hasHistory ? "Add an account or import a statement to trace your net worth over time." : ""}</span></div>)}
          <div className="atlas-net-breakdown">
            {!privacy && totalVol > 0 && (
              <div className="atlas-net-mix" aria-hidden="true">
                {cashAmt > 0 && <span className="mix-cash" style={{width: `${(cashAmt / totalVol) * 100}%`}} />}
                {invAmt > 0 && <span className="mix-inv" style={{width: `${(invAmt / totalVol) * 100}%`}} />}
                {debtAmt > 0 && <span className="mix-debt" style={{width: `${(debtAmt / totalVol) * 100}%`}} />}
              </div>
            )}
            <button onClick={() => navigate("Accounts")}><span><i className="mix-dot mix-cash" aria-hidden="true" />Cash & bank</span><strong>{money(position.cash)}</strong></button>
            <button onClick={() => navigate("Investments")}><span><i className="mix-dot mix-inv" aria-hidden="true" />Investments</span><strong>{money(investments.marketValue)}</strong></button>
            <button onClick={() => navigate("Debt & credit")}><span><i className="mix-dot mix-debt" aria-hidden="true" />Known debt</span><strong>{money(position.debt)}</strong></button>
          </div>
        </SpotlightSurface>
      </StaggerTile>

      {widgetVisible(ledger, "kpiCards") && (
        <div className="atlas-cycle atlas-21-metrics" aria-label="Reporting period totals">
          {metrics.map((metric, idx) => (
            <motion.button
              key={metric.label}
              type="button"
              className="atlas-kpi atlas-21-metric-cell"
              hidden={metric.target === "Payment calendar" && !widgetVisible(ledger, "upcomingBills")}
              onClick={() => navigate(metric.target)}
              initial={reduced ? false : {opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={reduced ? {duration: 0} : {duration: 0.28, delay: 0.06 + idx * 0.04, ease: [0.22, 1, 0.36, 1]}}
            >
              <div className="atlas-21-kpi-top">
                <small>{metric.label}</small>
                <span className="atlas-21-kpi-icon" data-tone={metric.tone}><Icon name={metric.icon} /></span>
              </div>
              <strong className="atlas-21-kpi-val">
                {privacy ? "Hidden" : <SlidingNumber value={metric.value} format={formatMoney} reduced={reduced} />}
              </strong>
              {!privacy && metric.label === "Net savings" && savingsRate !== null ? (
                <StatusBadge tone={savingsRate >= 20 ? "success" : savingsRate >= 0 ? "info" : "critical"}>{metric.note}</StatusBadge>
              ) : (
                <span className="atlas-21-kpi-note" data-tone={metric.tone}>{metric.note}</span>
              )}
            </motion.button>
          ))}
        </div>
      )}
      </div>
      {!privacy && (
        <section className="atlas-21-card-tabs atlas-21-analytics" aria-label="Live financial analytics">
          <div className="atlas-21-card-tabs-head atlas-21-analytics-head">
            <div>
              <h2>Live pulse</h2>
              <small>Interactive ledger breakdown · {monthLabel(month)}</small>
            </div>
            <SlidingTabs
              roleMode="group"
              label="Analytics view"
              value={analyticsTab}
              reduced={reduced}
              onChange={setAnalyticsTab}
              items={[
                {id: "cashflow", label: "Cashflow", icon: "activity"},
                {id: "categories", label: "Categories", icon: "chart", count: categoryBreakdown.filter(c => c.actual > 0).length},
                {id: "accounts", label: "Accounts", icon: "bank", count: accountBars.length}
              ]}
            />
          </div>

          <div className="atlas-21-card-tabs-body">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={analyticsTab}
                initial={reduced ? false : {opacity: 0, y: 4}}
                animate={{opacity: 1, y: 0}}
                exit={reduced ? undefined : {opacity: 0, y: -4}}
                transition={reduced ? {duration: 0} : {duration: 0.18, ease: [0.32, 0.72, 0, 1]}}
              >
                {analyticsTab === "cashflow" && (
                  <div className="atlas-21-flow">
                    {selectedFlow && (
                      <div className="atlas-21-flow-summary">
                        <div className="atlas-21-flow-period">
                          <strong>{monthLabel(selectedFlow.month)}</strong>
                          <StatusBadge tone={selectedFlow.net >= 0 ? "success" : "critical"} dot>
                            Net {selectedFlow.net >= 0 ? "+" : "−"}{money(Math.abs(selectedFlow.net))}
                          </StatusBadge>
                        </div>
                        <div className="atlas-21-flow-legend">
                          <span><i className="flow-dot is-in" aria-hidden="true" />Income <b>{money(selectedFlow.income)}</b></span>
                          <span><i className="flow-dot is-out" aria-hidden="true" />Spending <b>{money(selectedFlow.spending)}</b></span>
                        </div>
                      </div>
                    )}
                    <div className="atlas-21-bars" role="group" aria-label="6-month income and spending bars">
                      {cashflowSeries.map((col, idx) => {
                        const inPct = col.income > 0 ? Math.max(8, Math.round((col.income / maxFlow) * 100)) : 4;
                        const outPct = col.spending > 0 ? Math.max(8, Math.round((col.spending / maxFlow) * 100)) : 4;
                        const isSelected = idx === activeFlowIdx;
                        return (
                          <button
                            type="button"
                            key={col.month}
                            className="atlas-21-bar-col"
                            data-active={isSelected}
                            aria-pressed={isSelected}
                            aria-label={`${monthLabel(col.month)}: Income ${money(col.income)}, Spending ${money(col.spending)}`}
                            onPointerEnter={() => setActiveFlowIdx(idx)}
                            onFocus={() => setActiveFlowIdx(idx)}
                            onClick={() => setActiveFlowIdx(idx)}
                          >
                            <div className="atlas-21-bar-pair">
                              <motion.span
                                className="atlas-21-bar is-in"
                                data-zero={col.income === 0}
                                initial={reduced ? false : {scaleY: 0}}
                                animate={{scaleY: 1}}
                                transition={reduced ? {duration: 0} : {duration: 0.42, delay: idx * 0.04, ease: [0.22, 1, 0.36, 1]}}
                                style={{height: `${inPct}%`}}
                              />
                              <motion.span
                                className="atlas-21-bar is-out"
                                data-zero={col.spending === 0}
                                initial={reduced ? false : {scaleY: 0}}
                                animate={{scaleY: 1}}
                                transition={reduced ? {duration: 0} : {duration: 0.42, delay: idx * 0.04 + 0.05, ease: [0.22, 1, 0.36, 1]}}
                                style={{height: `${outPct}%`}}
                              />
                            </div>
                            <span className="atlas-21-bar-lbl">{col.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {analyticsTab === "categories" && (
                  <div className="atlas-21-cats">
                    {categoryBreakdown.length ? (
                      <>
                        {hasCategorySpend && (
                          <div className="atlas-21-cat-strip" aria-hidden="true">
                            {categoryBreakdown.filter(c => c.actual > 0).map((cat, idx) => (
                              <motion.span
                                key={cat.name}
                                initial={reduced ? false : {scaleX: 0}}
                                animate={{scaleX: 1}}
                                transition={reduced ? {duration: 0} : {duration: 0.4, delay: idx * 0.04}}
                                style={{width: `${Math.max(4, cat.share)}%`, background: cat.color}}
                              />
                            ))}
                          </div>
                        )}
                        <ul className="atlas-overview-list">
                          {categoryBreakdown.map(cat => {
                            const ratio = cat.limit > 0 ? Math.min(100, Math.round((cat.actual / cat.limit) * 100)) : cat.share;
                            const tone = cat.limit > 0 ? (cat.actual > cat.limit ? "critical" : cat.actual >= cat.limit * 0.85 ? "warning" : "success") : "neutral";
                            return (
                              <li key={cat.name}>
                                <button type="button" className="atlas-stream-row atlas-21-cat-row" onClick={() => navigate("Transactions")}>
                                  <span className="atlas-21-cat-dot" style={{background: cat.color}} aria-hidden="true" />
                                  <div className="atlas-21-cat-meta">
                                    <div className="atlas-21-cat-top">
                                      <strong>{cat.name}</strong>
                                      <small>{cat.limit > 0 ? `${money(cat.actual)} / ${money(cat.limit)}` : `${cat.share}% of spend`}</small>
                                    </div>
                                    <AnimatedBar value={ratio} max={100} label={`${cat.name} spend ratio`} reduced={reduced} />
                                  </div>
                                  <div className="atlas-21-cat-end">
                                    <b>{money(cat.actual)}</b>
                                    {cat.limit > 0 && (
                                      <StatusBadge tone={tone}>
                                        {cat.actual > cat.limit ? "Over" : cat.actual >= cat.limit * 0.85 ? "Near" : "On track"}
                                      </StatusBadge>
                                    )}
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    ) : (
                      <Empty icon="wallet" title="No category activity yet">
                        Expenses and category budgets for this reporting cycle appear here automatically.
                      </Empty>
                    )}
                  </div>
                )}

                {analyticsTab === "accounts" && (
                  <div className="atlas-21-accounts">
                    {accountBars.length ? (
                      <ul className="atlas-overview-list">
                        {accountBars.map(acc => {
                          const shareWidth = Math.max(6, Math.round((Math.abs(acc.amount) / maxAccountAmt) * 100));
                          const isCredit = acc.type === "credit";
                          const matchedAccount = ledger.accounts.find(a => a.id === acc.id);
                          return (
                            <li key={acc.id}>
                              <button
                                type="button"
                                className="atlas-stream-row atlas-21-cat-row"
                                onClick={() => navigate(isCredit ? "Card statements" : acc.type === "investment" ? "Investments" : "Accounts", isCredit ? acc.id : undefined)}
                              >
                                {matchedAccount && institutionFor(matchedAccount)
                                  ? <InstitutionMark account={matchedAccount} size="sm" />
                                  : <span className="atlas-tx-avatar" data-kind={acc.type} aria-hidden="true"><Icon name={isCredit ? "card" : acc.type === "investment" ? "chart" : "bank"} /></span>}
                                <div className="atlas-21-cat-meta">
                                  <div className="atlas-21-cat-top">
                                    <strong>{acc.name}</strong>
                                    <small>{isCredit && acc.limit > 0 ? `${(acc.utilization ?? 0).toFixed(1)}% of limit` : acc.type}</small>
                                  </div>
                                  <AnimatedBar value={shareWidth} max={100} label={`${acc.name} share`} reduced={reduced} />
                                </div>
                                <div className="atlas-21-cat-end">
                                  <b className={acc.amount < 0 || isCredit ? "" : "atlas-amt-pos"}>{money(acc.amount)}</b>
                                </div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <Empty icon="wallet" title="No connected accounts">
                        Add a bank account, credit card, or holding to visualize live balances.
                      </Empty>
                    )}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>
      )}
      {!privacy && widgetVisible(ledger, "recentActivity") && (
        <Section title="Recent activity" action={() => navigate("Transactions")}>
          {activity.length ? (
            <ul className="atlas-overview-list atlas-21-feed">
              {activity.map(item => {
                const labelText = item.note || item.category || kinds[item.type];
                const isInflow = item.type === "income" || item.type === "refund";
                return (
                  <li key={item.id}>
                    <button className="atlas-stream-row atlas-21-feed-row" onClick={() => navigate("Transactions")}>
                      <span className="atlas-tx-avatar" data-kind={item.type} aria-hidden="true"><Icon name={entryIcon(item.type)} /></span>
                      <span>
                        <strong>{labelText}</strong>
                        <small>{dateText(item.date)} · {item.category || kinds[item.type]}</small>
                      </span>
                      <b className={isInflow ? "atlas-amt-pos" : ""}>{activityAmount(item.type, item.signed)}</b>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty icon="transfer" title="No transactions in this period">
              Use + New transaction or drop a bank/card statement to populate your ledger.
            </Empty>
          )}
        </Section>
      )}
      {!privacy && (
        <div className="atlas-21-dual-wells">
          <div className="atlas-21-well">
            <div className="atlas-21-well-head">
              <span>Monthly budget</span>
              <button type="button" className="atlas-inline-link" onClick={() => navigate("Monthly budget")}>Review <Icon name="right" /></button>
            </div>
            {planned > 0 ? (
              <div className="atlas-progress-list">
                <strong>{money(planned - spent)} remaining</strong>
                <AnimatedBar value={spent} max={planned} label="Monthly budget used" reduced={reduced} />
                <small>{money(spent)} spent of {money(planned)}</small>
              </div>
            ) : (
              <Empty icon="wallet" title="No monthly budget">Assign category caps to track spending.</Empty>
            )}
          </div>
          {widgetVisible(ledger, "goals") && (
            <div className="atlas-21-well">
              <div className="atlas-21-well-head">
                <span>Savings goals</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Goals")}>All goals <Icon name="right" /></button>
              </div>
              {goals.length ? (
                <ul className="atlas-overview-list atlas-progress-list">
                  {goals.map(goal => (
                    <li key={field(goal, "id")}>
                      <div className="atlas-21-goal-row">
                        <strong>{field(goal, "name")}</strong>
                        <small>{money(minor(Number(goal.saved) || 0))} / {money(minor(Number(goal.target) || 0))}</small>
                      </div>
                      <AnimatedBar value={Math.max(0, Number(goal.saved) || 0)} max={Math.max(1, Number(goal.target) || 0)} label={field(goal, "name") + " progress"} reduced={reduced} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty icon="goals" title="No active goals">Create a savings target to track progress.</Empty>
              )}
            </div>
          )}
        </div>
      )}
      {!privacy && (widgetVisible(ledger, "calendarMini") || widgetVisible(ledger, "cardUtilisation") || widgetVisible(ledger, "subscriptionAlerts") || widgetVisible(ledger, "anomalyFeed") || widgetVisible(ledger, "staleData") || widgetVisible(ledger, "savedQuestions")) && (
        <div className="atlas-widget-gallery">
          {widgetVisible(ledger, "calendarMini") && miniWeek.length > 0 && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Upcoming week mini-calendar">
              <div className="atlas-21-well-head">
                <span>7-day calendar</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Payment calendar")}>Open calendar <Icon name="right" /></button>
              </div>
              <div className="atlas-mini-week">
                {miniWeek.map(d => (
                  <button key={d.date} type="button" className="atlas-mini-day" data-due={d.count > 0} data-today={d.date === asOf}
                    onClick={() => navigate("Payment calendar")}>
                    <small>{d.label}</small>
                    <strong>{d.day}</strong>
                    <span>{d.count > 0 ? money(d.due) : "Clear"}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {widgetVisible(ledger, "cardUtilisation") && cards.length > 0 && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Card utilisation gauges">
              <div className="atlas-21-well-head">
                <span>Card utilisation</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Debt & credit")}>Details <Icon name="right" /></button>
              </div>
              <ul className="atlas-overview-list atlas-progress-list">
                {cards.slice(0, 4).map(c => {
                  const u = cardUsage(ledger, c, asOf);
                  const pct = Math.round(u.utilization ?? 0);
                  return (
                    <li key={c.id}>
                      <div className="atlas-21-goal-row">
                        <strong>{c.name}</strong>
                        <StatusBadge tone={pct > 50 ? "warning" : pct > 30 ? "info" : "success"}>{pct}%</StatusBadge>
                      </div>
                      <AnimatedBar value={u.used} max={Math.max(1, u.limit)} label={`${c.name} utilisation`} reduced={reduced} />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {widgetVisible(ledger, "subscriptionAlerts") && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Subscription and mandate radar">
              <div className="atlas-21-well-head">
                <span>Subscriptions & mandates</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Bills & policies")}>Manage <Icon name="right" /></button>
              </div>
              {subAlerts.length > 0 ? (
                <ul className="atlas-overview-list">
                  {subAlerts.slice(0, 3).map(s => (
                    <li key={s.id} className="atlas-widget-line">
                      <strong>{s.name}</strong>
                      <small>{s.priceDelta > 0 ? `Price rose ${money(s.previousAmount!)} → ${money(s.amount)}` : `Mandate ${s.mandateStatus}`}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No subscription price increases or expired mandates detected.</p>
              )}
            </section>
          )}
          {widgetVisible(ledger, "anomalyFeed") && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Anomaly feed">
              <div className="atlas-21-well-head">
                <span>Anomaly & spike radar</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Insights")}>Insights <Icon name="right" /></button>
              </div>
              {anomalies.length > 0 ? (
                <ul className="atlas-overview-list">
                  {anomalies.map(a => (
                    <li key={a.id}>
                      <button type="button" className="atlas-stream-row" onClick={() => navigate(a.view, a.target)}>
                        <span className="atlas-tx-avatar" data-kind="expense"><Icon name="bell" /></span>
                        <span><strong>{a.title}</strong><small>{a.detail}</small></span>
                        <Icon name="right" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No duplicate debits or category spending spikes right now.</p>
              )}
            </section>
          )}
          {widgetVisible(ledger, "staleData") && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Stale balances and valuations">
              <div className="atlas-21-well-head">
                <span>Data freshness</span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Accounts")}>Confirm <Icon name="right" /></button>
              </div>
              {staleAccounts.length > 0 || staleInvestments.length > 0 ? (
                <ul className="atlas-overview-list">
                  {staleAccounts.slice(0, 3).map(({account, age}) => (
                    <li key={account.id} className="atlas-widget-line">
                      <strong>{account.name}</strong>
                      <StatusBadge tone={age.tone === "stale" ? "warning" : "info"} dot>{age.label}</StatusBadge>
                    </li>
                  ))}
                  {staleInvestments.slice(0, 2).map(p => (
                    <li key={p.id} className="atlas-widget-line">
                      <strong>{p.name} valuation</strong>
                      <small>{p.staleDays >= 999 ? "No price yet" : `${p.staleDays}d old`}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">All balances and valuations are fresh.</p>
              )}
            </section>
          )}
          {widgetVisible(ledger, "savedQuestions") && (
            <section className="atlas-21-well atlas-editions-surface" aria-label="Ask Atlas shortcuts">
              <div className="atlas-21-well-head">
                <span className="atlas-inline-brand"><AtlasEditionsLogo size="sm" /><span>Ask Atlas shortcuts</span></span>
                <button type="button" className="atlas-inline-link" onClick={() => navigate("Assistant")}>Assistant <Icon name="right" /></button>
              </div>
              <div className="atlas-quick-hints">
                {savedQuestions.map(q => (
                  <button key={q} type="button" onClick={() => answerShortcut(q)}>
                    <Icon name="sparkle" /><span>{q}</span>
                  </button>
                ))}
              </div>
              {shortcutAnswer && <div className="atlas-shortcut-reply" role="status">
                <small>{shortcutAnswer.question}</small>
                <p>{shortcutAnswer.answer}</p>
              </div>}
            </section>
          )}
        </div>
      )}
    </div>

    <div className="atlas-overview-side">
      <div className="atlas-brief-slot" ref={attention} />
      {!privacy && (
        <section className="atlas-21-card-tabs" aria-label="Workspace planner and statements">
          <div className="atlas-21-card-tabs-head">
            <SlidingTabs
              roleMode="group"
              label="Workspace panels"
              value={railTab}
              reduced={reduced}
              onChange={setRailTab}
              items={[
                {id: "schedule", label: "Schedule", icon: "calendar", count: schedule.payments.length},
                {id: "cards", label: "Statements", icon: "receipt"}
              ]}
            />
          </div>

          <div className="atlas-21-card-tabs-body">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={railTab}
                initial={reduced ? false : {opacity: 0, y: 4}}
                animate={{opacity: 1, y: 0}}
                exit={reduced ? undefined : {opacity: 0, y: -4}}
                transition={reduced ? {duration: 0} : {duration: 0.18, ease: [0.32, 0.72, 0, 1]}}
              >
                {railTab === "schedule" && (
              <div className="atlas-21-tab-pane">
                {schedule.due > 0 && (
                  <div className="atlas-21-runway">
                    <div className="atlas-21-goal-row">
                      <span>Cash due in 14 days</span>
                      <StatusBadge tone={runwayCoverage >= 100 ? "success" : runwayCoverage >= 60 ? "warning" : "critical"}>{runwayCoverage}% covered</StatusBadge>
                    </div>
                    <AnimatedBar value={runwayCoverage} max={100} label="14-day cash coverage" reduced={reduced} />
                    <small>{money(schedule.due)} due · {money(schedule.available)} available</small>
                    {schedule.shortfall > 0 && <strong className="atlas-shortfall">{money(schedule.shortfall)} short</strong>}
                  </div>
                )}
                {upcoming.length ? (
                  <ul className="atlas-overview-list">
                    {upcoming.map(item => {
                      const linkedAccount = ledger.accounts.find(a => a.id === (item.cardId || item.accountId));
                      const hasBankLogo = Boolean(linkedAccount && institutionFor(linkedAccount));
                      return (
                      <li key={item.id}>
                        <button
                          className="atlas-stream-row"
                          onClick={() => item.installment ? navigate("EMIs & recoveries") : item.cardId ? navigate("Card statements", item.cardId) : navigate("Payment calendar")}
                        >
                          {hasBankLogo && linkedAccount
                            ? <InstitutionMark account={linkedAccount} size="sm" />
                            : <span className="atlas-tx-avatar" data-kind={item.cardId ? "cardPayment" : "schedule"} aria-hidden="true"><Icon name={item.cardId ? "card" : "calendar"} /></span>}
                          <span>
                            <strong>{item.name}</strong>
                            <small>{dateText(item.date)}{item.projected ? " · Estimated" : item.pending ? " · Pending" : ""}</small>
                          </span>
                          <b>{money(item.amount)}</b>
                        </button>
                      </li>
                      );
                    })}
                  </ul>
                ) : (
                  <Empty icon="calendar" title="No cash due in the next 14 days">
                    Upcoming bills, EMIs, and card statements appear here automatically.
                  </Empty>
                )}
                {schedule.payments.length > 4 && <button type="button" className="atlas-inline-link" aria-expanded={expandedSchedule}
                  onClick={() => setExpandedSchedule(!expandedSchedule)}>
                  {expandedSchedule ? "Show fewer payments" : "View all " + schedule.payments.length + " payments"}
                </button>}
                {schedule.charges.length > 0 && <p className="muted">{schedule.charges.length} scheduled card {schedule.charges.length === 1 ? "charge" : "charges"} · {money(sum(schedule.charges.map(item => item.amount)))} before settlement</p>}
                <div className="atlas-21-pane-foot">
                  <button type="button" className="atlas-inline-link" onClick={() => navigate("Payment calendar")}>
                    Open payment calendar <Icon name="right" />
                  </button>
                </div>
              </div>
            )}

            {railTab === "cards" && (
              <div className="atlas-21-tab-pane atlas-21-plan-pane">
                <button className="atlas-stream-row atlas-21-well atlas-inbox-link" onClick={onImport}>
                  <span className="atlas-tx-avatar" data-kind="inbox" aria-hidden="true"><Icon name="file" /></span>
                  <span>
                    <strong>Import bank or card statement</strong>
                    <small>Auto-detect account, categories & card repayments</small>
                  </span>
                  <Icon name="right" />
                </button>
                {documentReview}
              </div>
            )}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>
      )}
      {!privacy && widgetVisible(ledger, "cardBills") && card && (() => {
        const cardBank = institutionFor(card);
        const cardEnding = field(card, "messageEnding");
        const cardStyle = cardBank ? {
          "--card-surface": cardBank.creditBg,
          "--card-accent": cardBank.creditAccent,
          "--card-ink": cardBank.creditInk
        } as CSSProperties : undefined;
        return (
        <Section title="My cards" action={() => navigate("Accounts")}>
          <button
            className="atlas-mini-card"
            data-bank={cardBank?.id ?? "generic"}
            style={cardStyle}
            onClick={() => navigate("Card statements", card.id)}
          >
            <span>{card.name}<Icon name="card" /></span>
            {(cardBank || cardEnding) && <div className="atlas-mini-card-brands">
              {cardBank && <InstitutionMark account={card} size="sm" />}
              {cardEnding && <small className="atlas-card-digits">•••• {cardEnding}</small>}
              <CardNetworkBadge account={card} />
            </div>}
            <strong>{money(balance(ledger, card, asOf))}</strong>
            <small>{statement ? money(statementAmounts(ledger, statement, asOf).due) + " statement due" : usage?.limit ? (usage.utilization ?? 0).toFixed(1) + "% of limit used" : "View statements"}</small>
          </button>
          <div className="mini-card-controls">
            <button className="icon-button" disabled={cards.length < 2} onClick={() => setCardIndex((cardIndex + cards.length - 1) % cards.length)} aria-label="Previous card"><Icon name="left" /></button>
            <button className="icon-button" disabled={cards.length < 2} onClick={() => setCardIndex((cardIndex + 1) % cards.length)} aria-label="Next card"><Icon name="right" /></button>
          </div>
        </Section>
        );
      })()}
    </div>
  </div>;
}
