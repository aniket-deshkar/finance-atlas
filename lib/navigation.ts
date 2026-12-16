import type {IconName} from "../app/icons";
import {row, type Ledger} from "./ledger";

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
  Overview: "indigo",
  "Daily hub": "teal",
  Transactions: "emerald",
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
  Documents: "amber",
  Tax: "teal",
  Investments: "cobalt",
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
export const primaryViews: View[] = ["Overview", "Transactions", "Payment calendar", "Accounts", "Goals"];
export const navGroups: {label: string; icon: IconName; views: View[]}[] = [
  {label: "Activity", icon: "transfer", views: ["Transactions", "Reconciliation", "Daily hub", "Cashback"]},
  {label: "Net worth", icon: "wallet", views: ["Accounts", "Card statements", "Investments", "Debt & credit"]},
  {label: "Payments", icon: "calendar", views: ["Payment calendar", "Bills & policies", "EMIs & recoveries", "Salary & transfers"]},
  {label: "Planning", icon: "target", views: ["Monthly budget", "Goals", "12-month plan", "Insights", "Monthly report"]},
  {label: "Records", icon: "layers", views: ["Documents", "Receipts", "Tax", "Vehicles"]}
];
export const layouts = [
  {id: "left", name: "Left sidebar"}, {id: "right", name: "Right sidebar"}, {id: "compact", name: "Compact rail"},
  {id: "top", name: "Top navigation"}, {id: "top-centered", name: "Top centred"}, {id: "bottom-centered", name: "Bottom centred"}, {id: "bottom-wide", name: "Bottom full width"}
];
export const widgets = [
  {id: "kpiCards", name: "Income, spending and savings"}, {id: "goals", name: "Savings goals"}, {id: "cashFlow", name: "Activity graph"},
  {id: "recentActivity", name: "Recent history"}, {id: "cardBills", name: "Credit card preview"}, {id: "upcomingBills", name: "Projected cash surplus"}
];
export function orderedViews(s: Ledger): View[] {
  const config = row(s.settings.uiCustomization);
  const order = Array.isArray(config.tabOrder) ? config.tabOrder as string[] : [];
  const hidden = Array.isArray(config.hiddenTabs) ? config.hiddenTabs as string[] : [];
  const sorted = [...views].sort((a, b) => {
    const aIndex = order.indexOf(viewIds[a]), bIndex = order.indexOf(viewIds[b]);
    return (aIndex < 0 ? 1000 + views.indexOf(a) : aIndex) - (bIndex < 0 ? 1000 + views.indexOf(b) : bIndex);
  });
  const assistantEnabled = process.env.NEXT_PUBLIC_ATLAS_DEMO !== "true";
  return sorted.filter(view => view === "Overview" || view === "Data & settings" || (view === "Assistant" ? assistantEnabled : !hidden.includes(viewIds[view])));
}
export const widgetVisible = (s: Ledger, id: string) => !((row(s.settings.uiCustomization).hiddenWidgets as string[] | undefined) ?? []).includes(id);
