import type {IconName} from "../app/icons";
import {row, type Ledger} from "./ledger.ts";

export const views = ["Overview", "Daily hub", "Transactions", "Accounts", "Card statements", "Bills & policies", "EMIs & recoveries",
  "Monthly budget", "Payment calendar", "Salary & transfers", "Goals", "12-month plan", "Insights", "Debt & credit",
  "Reconciliation", "Cashback", "Receipts", "Monthly report", "Documents", "Tax", "Investments", "Vehicles", "Assistant", "Data & settings"] as const;
export type View = typeof views[number];
export const viewIcons: Record<View, IconName> = {
  Overview: "overview", "Daily hub": "activity", Transactions: "movement", Accounts: "vault", "Card statements": "card",
  "Bills & policies": "schedule", "EMIs & recoveries": "activity", "Monthly budget": "wallet", "Payment calendar": "schedule",
  "Salary & transfers": "transfer", Goals: "target", "12-month plan": "chart", Insights: "chart", "Debt & credit": "card",
  Reconciliation: "shield", Cashback: "income", Receipts: "receipt", "Monthly report": "chart", "Data & settings": "sliders",
  Documents: "file", Tax: "file", Investments: "activity", Vehicles: "vehicle", Assistant: "chat"
};
export type IconTone = "indigo" | "emerald" | "sky" | "cyan" | "amber" | "violet" | "rose" | "pink" | "cobalt" | "orange" | "teal";

export const viewTones: Record<View, IconTone> = {
  Overview: "emerald",
  "Daily hub": "teal",
  Transactions: "cobalt",
  Accounts: "sky",
  "Card statements": "cyan",
  "Bills & policies": "amber",
  "EMIs & recoveries": "violet",
  "Monthly budget": "rose",
  "Payment calendar": "amber",
  "Salary & transfers": "sky",
  Goals: "pink",
  "12-month plan": "cobalt",
  Insights: "indigo",
  "Debt & credit": "orange",
  Reconciliation: "teal",
  Cashback: "emerald",
  Receipts: "orange",
  "Monthly report": "violet",
  "Data & settings": "indigo",
  Documents: "cyan",
  Tax: "emerald",
  Investments: "indigo",
  Vehicles: "rose",
  Assistant: "emerald",
};

export const viewIds: Record<View, string> = {
  Overview: "overview", "Daily hub": "daily", Transactions: "transactions", Accounts: "accounts", "Card statements": "statements",
  "Bills & policies": "bills", "EMIs & recoveries": "emis", "Monthly budget": "budgets", "Payment calendar": "calendar",
  "Salary & transfers": "salary", Goals: "goals", "12-month plan": "forecast", Insights: "insights", "Debt & credit": "debt",
  Reconciliation: "reconcile", Cashback: "rewards", Receipts: "receipts", "Monthly report": "report", "Data & settings": "settings",
  Documents: "documents", Tax: "tax", Investments: "investments", Vehicles: "vehicles", Assistant: "assistant"
};
export const primaryViews: View[] = [
  "Overview",
  "Daily hub",
  "Transactions",
  "Accounts",
  "Card statements",
  "Monthly budget",
  "Payment calendar",
  "Goals"
];
export type NavGroupId = "wealth" | "payments" | "planning" | "records";
export const navGroupIds: NavGroupId[] = ["wealth", "payments", "planning", "records"];
export const navGroups: {id: NavGroupId; label: string; icon: IconName; views: View[]}[] = [
  {id: "wealth", label: "Wealth & Debt", icon: "card", views: ["Debt & credit", "EMIs & recoveries", "Investments"]},
  {id: "payments", label: "Payments", icon: "schedule", views: ["Bills & policies", "Salary & transfers", "Cashback"]},
  {id: "planning", label: "Analysis & Plans", icon: "chart", views: ["12-month plan", "Insights", "Monthly report"]},
  {id: "records", label: "Statements & Tax", icon: "layers", views: ["Reconciliation", "Documents", "Receipts", "Tax", "Vehicles"]}
];
export const layouts = [
  {id: "left", name: "Left sidebar"}, {id: "right", name: "Right sidebar"}, {id: "compact", name: "Compact rail"},
  {id: "top", name: "Top navigation"}, {id: "top-centered", name: "Top centred"}, {id: "bottom-centered", name: "Bottom centred"}, {id: "bottom-wide", name: "Bottom full width"}
];
export const widgets = [
  {id: "kpiCards", name: "Income, spending and savings"}, {id: "goals", name: "Savings goals"}, {id: "cashFlow", name: "Activity graph"},
  {id: "recentActivity", name: "Recent history"}, {id: "cardBills", name: "Credit card preview"}, {id: "upcomingBills", name: "Projected cash surplus"},
  {id: "calendarMini", name: "Upcoming week mini-calendar"}, {id: "cardUtilisation", name: "Card utilisation gauges"},
  {id: "subscriptionAlerts", name: "Subscription price & renewal radar"}, {id: "anomalyFeed", name: "Spending anomalies & duplicates"},
  {id: "staleData", name: "Stale balances & valuations"}, {id: "savedQuestions", name: "Ask Atlas pinned shortcuts"}
];
export function orderedViews(s: Ledger): View[] {
  const config = row(s.settings.uiCustomization);
  const order = Array.isArray(config.tabOrder) ? config.tabOrder as string[] : [];
  const hidden = Array.isArray(config.hiddenTabs) ? config.hiddenTabs as string[] : [];
  const sidebarSections = row(config.sidebarSections);
  const sorted = [...views].sort((a, b) => {
    const aIndex = order.indexOf(viewIds[a]), bIndex = order.indexOf(viewIds[b]);
    return (aIndex < 0 ? 1000 + views.indexOf(a) : aIndex) - (bIndex < 0 ? 1000 + views.indexOf(b) : bIndex);
  });
  const assistantEnabled = process.env.NEXT_PUBLIC_ATLAS_DEMO !== "true";
  return sorted.filter(view => view === "Overview" || view === "Data & settings" || (view === "Assistant" ? assistantEnabled : !hidden.includes(viewIds[view]) && sidebarSections[viewIds[view]] !== "hidden"));
}
export function defaultSidebarSection(view: View): "primary" | NavGroupId | "system" {
  if (view === "Assistant" || view === "Data & settings") return "system";
  if (primaryViews.includes(view)) return "primary";
  return navGroups.find(g => g.views.includes(view))?.id ?? "primary";
}
export function defaultSubtabGroup(view: View): "standalone" | NavGroupId {
  if (primaryViews.includes(view) || view === "Assistant" || view === "Data & settings") return "standalone";
  return navGroups.find(g => g.views.includes(view))?.id ?? "standalone";
}
export function groupDisplayName(s: Ledger, id: NavGroupId): string {
  const custom = row(row(s.settings.uiCustomization).groupNames)[id];
  const def = navGroups.find(g => g.id === id)?.label ?? id;
  return typeof custom === "string" && custom.trim() ? custom.trim() : def;
}
export function sidebarPlacement(s: Ledger, available: View[]) {
  const sections = row(row(s.settings.uiCustomization).sidebarSections);
  const sectionFor = (view: View): string => {
    if (view === "Overview") return "primary";
    if (view === "Assistant" || view === "Data & settings") return "system";
    const chosen = sections[viewIds[view]];
    if (chosen === "primary" || (typeof chosen === "string" && navGroups.some(g => g.id === chosen))) return chosen;
    return defaultSidebarSection(view);
  };
  const primary = available.filter(v => sectionFor(v) === "primary");
  const folders = navGroups.map(g => ({
    id: g.id,
    label: groupDisplayName(s, g.id),
    icon: g.icon,
    views: available.filter(v => v !== "Overview" && sectionFor(v) === g.id)
  })).filter(g => g.views.length > 0);
  return {primary, folders};
}
export function subtabsForView(s: Ledger, view: View): {label: string; items: View[]} | null {
  const available = orderedViews(s);
  const subtabs = row(row(s.settings.uiCustomization).subtabGroups);
  const groupFor = (item: View): string => {
    if (item === "Overview" || item === "Assistant" || item === "Data & settings") return "standalone";
    const chosen = subtabs[viewIds[item]];
    if (chosen === "standalone" || (typeof chosen === "string" && navGroups.some(g => g.id === chosen))) return chosen;
    return defaultSubtabGroup(item);
  };
  const groupId = groupFor(view);
  if (groupId === "standalone") return null;
  const items = available.filter(item => groupFor(item) === groupId);
  if (items.length <= 1) return null;
  const label = navGroups.some(g => g.id === groupId) ? groupDisplayName(s, groupId as NavGroupId) : groupId;
  return {label, items};
}
export const widgetVisible = (s: Ledger, id: string) => !((row(s.settings.uiCustomization).hiddenWidgets as string[] | undefined) ?? []).includes(id);
