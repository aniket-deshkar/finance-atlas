import {personalReminders} from "./attention.ts";
import {obligations} from "./finance.ts";
import {vehicleReminders} from "./assets.ts";
import {dayShift, field, money, row, rows, validDate, type Ledger} from "./ledger.ts";

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function icsDate(date: string): string {
  return date.replaceAll("-", "");
}

export function buildCalendarIcs(
  ledger: Ledger,
  asOf: string,
  options: {days?: number; hideAmounts?: boolean} = {},
): string {
  const days = options.days ?? 90;
  const end = dayShift(asOf, days);
  const hideAmounts = options.hideAmounts === true;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Finance Atlas//Personal Ledger//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Finance Atlas Reminders",
  ];

  const addEvent = (uid: string, date: string, summary: string, description: string) => {
    if (!validDate(date)) return;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}@finance-atlas.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(date)}`,
      `DTEND;VALUE=DATE:${icsDate(dayShift(date, 1))}`,
      `SUMMARY:${escapeIcs(summary)}`,
      `DESCRIPTION:${escapeIcs(description)}`,
      "BEGIN:VALARM",
      "TRIGGER:-PT9H",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcs(summary)}`,
      "END:VALARM",
      "END:VEVENT",
    );
  };

  for (const item of obligations(ledger, asOf, end, asOf)) {
    const amountSuffix = !hideAmounts && item.amount > 0 ? ` (${money(item.amount)})` : "";
    addEvent(
      `due-${item.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
      item.date,
      `${item.name}${amountSuffix}`,
      `${item.kind} · Open Finance Atlas Payment calendar to record.`,
    );
  }
  for (const rem of personalReminders(ledger)) {
    if (rem.date >= asOf && rem.date <= end) {
      addEvent(`rem-${rem.id}`, rem.date, rem.title, "Personal reminder from Finance Atlas.");
    }
  }
  for (const veh of vehicleReminders(ledger, asOf, end)) {
    addEvent(`veh-${veh.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`, veh.date, veh.name, "Vehicle document/service reminder.");
  }
  for (const plan of rows(ledger.settings.servicePlans)) {
    const expiry = field(plan, "policyEndDate");
    if (validDate(expiry) && expiry >= asOf && expiry <= end) {
      addEvent(`pol-${field(plan, "id")}`, expiry, `Policy renewal · ${field(plan, "name")}`, "Policy coverage ends on this date.");
    }
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

export function buildUpiIntentUri({
  pa,
  pn,
  am,
  tn,
}: {
  pa: string;
  pn: string;
  am: number;
  tn?: string;
}): string | null {
  const vpa = pa.trim();
  if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,40}$/.test(vpa)) return null;
  if (!Number.isFinite(am) || am <= 0) return null;
  const params = new URLSearchParams({
    pa: vpa,
    pn: (pn || "Payee").trim().slice(0, 60),
    am: (am / 100).toFixed(2),
    cu: "INR",
    ...(tn?.trim() ? {tn: tn.trim().slice(0, 80)} : {}),
  });
  return `upi://pay?${params.toString()}`;
}

export function defaultUpiVpa(ledger: Ledger): string {
  return field(row(ledger.settings.dailyV6), "defaultUpiVpa");
}
