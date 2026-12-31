import {vehicleCosts, workspaceRows} from "./assets.ts";
import {postedRows} from "./finance.ts";
import {dayShift, field, minor, monthShift, reportPeriod, type Entry, type Ledger} from "./ledger.ts";
import {transactionTags} from "./finance-answers.ts";

export type TimelineWidgetItem = {
  id: string;
  date: string;
  note: string;
  category: string;
  accountName: string;
  amountMinor: number;
  type: Entry["type"];
  city?: string;
  placeLabel?: string;
  collection?: string;
};

export type SpendTimelineDay = {
  date: string;
  totalSpentMinor: number;
  cities: string[];
  items: TimelineWidgetItem[];
};

export type SpendTimelineWidget = {
  kind: "spend-timeline";
  id: string;
  title: string;
  subtitle: string;
  totalSpentMinor: number;
  totalInflowMinor: number;
  entryCount: number;
  mappedCount: number;
  cities: string[];
  categories: {name: string; amountMinor: number; count: number}[];
  entryIds: string[];
  days: SpendTimelineDay[];
};

export type CategoryBreakdownWidget = {
  kind: "category-breakdown";
  id: string;
  title: string;
  subtitle: string;
  totalMinor: number;
  items: {category: string; amountMinor: number; count: number; pct: number}[];
};

export type AssistantWidget = SpendTimelineWidget | CategoryBreakdownWidget;

const REGION_ALIASES: Record<string, string[]> = {
  europe: [
    "europe", "euro", "eu", "eur", "schengen", "france", "paris", "nice", "lyon",
    "italy", "rome", "milan", "venice", "florence", "switzerland", "zurich", "geneva",
    "interlaken", "lucerne", "germany", "berlin", "munich", "frankfurt", "spain",
    "madrid", "barcelona", "netherlands", "amsterdam", "austria", "vienna", "salzburg",
    "portugal", "lisbon", "porto", "belgium", "brussels", "prague", "czech", "greece",
    "athens", "uk", "london", "scotland", "edinburgh", "eurostar", "sncf", "trenitalia",
    "db bahn", "ryanair", "easyjet", "lufthansa", "klm", "chf", "gbp",
  ],
  india: [
    "india", "nagpur", "mumbai", "pune", "delhi", "bengaluru", "bangalore", "hyderabad",
    "chennai", "goa", "jaipur", "maharashtra", "inr", "upi", "irctc",
  ],
};

const STOP_WORDS = new Set([
  "create", "make", "show", "build", "generate", "give", "dynamic", "timeline", "map",
  "expenses", "expense", "spending", "spend", "transactions", "transaction", "my", "the",
  "in", "of", "for", "on", "at", "to", "from", "all", "and", "or", "with", "during",
  "did", "i", "me", "please", "breakdown", "summary", "chronological", "trip", "travel",
  "report", "cost", "costs", "money", "last", "this", "month", "year", "days",
]);

export function detectWebResearchRequest(question: string): {wantsWeb: boolean; urls: string[]} {
  const urls = [...new Set(
    (question.match(/https:\/\/[^\s<>)"']+/gi) ?? [])
      .map(u => u.replace(/[.,;!?]+$/, ""))
      .filter(u => {
        try {
          const parsed = new URL(u);
          return parsed.protocol === "https:" && parsed.hostname.includes(".");
        } catch {
          return false;
        }
      })
  )].slice(0, 3);

  const wantsWeb = urls.length > 0 ||
    /\b(?:search|look\s*up|google|web|latest|current|rules?|rbi|lrs|gst|tax\s*slab|forex\s*markup|lounge\s*access|terms?\s*and\s*conditions|t&c|fee\s*schedule|weather|exchange\s*rate)\b/i.test(question);

  return {wantsWeb, urls};
}

function inferDateWindow(question: string, ledger: Ledger, asOf: string): {start: string; end: string; label: string} {
  const lower = question.toLowerCase();
  const yearMatch = /\b(20\d{2})\b/.exec(lower);
  if (/\bthis month\b/.test(lower)) {
    const p = reportPeriod(ledger, asOf.slice(0, 7));
    return {...p, label: asOf.slice(0, 7)};
  }
  if (/\blast month\b/.test(lower)) {
    const prev = monthShift(asOf.slice(0, 7), -1);
    const p = reportPeriod(ledger, prev);
    return {...p, label: prev};
  }
  if (/\blast 30 days\b/.test(lower)) {
    return {start: dayShift(asOf, -30), end: asOf, label: "Last 30 days"};
  }
  if (/\blast 90 days\b|\blast 3 months\b/.test(lower)) {
    return {start: dayShift(asOf, -90), end: asOf, label: "Last 3 months"};
  }
  if (/\blast 6 months\b/.test(lower)) {
    return {start: dayShift(asOf, -183), end: asOf, label: "Last 6 months"};
  }
  if (yearMatch) {
    return {start: `${yearMatch[1]}-01-01`, end: `${yearMatch[1]}-12-31`, label: yearMatch[1]};
  }
  return {start: "0001-01-01", end: asOf, label: "All recorded dates"};
}

export function planAssistantWidget(question: string, ledger: Ledger, asOf: string): AssistantWidget | null {
  const clean = question.trim();
  const lower = clean.toLowerCase();
  const wantsTimeline = /\b(?:timeline|itinerary|chronological|route|journey|trip|visited|travel|expenses?\s+in|spend\s+in|spent\s+in|did\s+in)\b/i.test(lower);
  const wantsBreakdown = /\b(?:breakdown|by\s+category|category\s+split|vehicle\s+cost|where\s+did\s+i\s+spend)\b/i.test(lower);

  if (!wantsTimeline && !wantsBreakdown) return null;

  const accountMap = new Map(ledger.accounts.map(a => [a.id, a.name]));
  const vehicles = workspaceRows(ledger, "vehicles");
  const vehicleLinks = workspaceRows(ledger, "vehicleLinks");
  const vehicleByTx = new Map(vehicleLinks.map(l => [field(l, "transactionId"), field(l, "vehicleId")]));

  const windowRange = inferDateWindow(clean, ledger, asOf);
  const hashTags = (lower.match(/#[\p{L}\p{N}_-]+/gu) ?? []).map(t => t.slice(1));

  // Detect matched region alias (e.g. "europe")
  const matchedRegion = Object.entries(REGION_ALIASES).find(([region]) => new RegExp(`\\b${region}\\b`, "i").test(lower));

  // Extract content keywords (e.g. "nagpur", "cafe", "paris", "goa", car name)
  const tokens = (lower.match(/[\p{L}\p{N}_-]{3,}/gu) ?? [])
    .filter(tok => !STOP_WORDS.has(tok) && !/^20\d{2}$/.test(tok) && !hashTags.includes(tok));

  const matchedVehicle = vehicles.find(v => {
    const vName = field(v, "name").toLowerCase();
    return vName && (lower.includes(vName) || tokens.some(t => vName.includes(t)));
  });

  const rows = postedRows(ledger, windowRange.start, windowRange.end, asOf)
    .filter(e => !e.reversal);

  const entrySearchBlob = (entry: Entry): string => {
    const tags = transactionTags(entry).join(" ");
    const vId = vehicleByTx.get(entry.id);
    const vName = vId ? field(vehicles.find(v => v.id === vId) ?? {}, "name") : "";
    return [
      entry.note,
      entry.category,
      entry.collection,
      entry.person,
      entry.location?.label,
      entry.location?.city,
      entry.location?.address,
      tags,
      vName,
      accountMap.get(entry.accountId),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  };

  let matching = rows.filter(entry => {
    if (matchedVehicle && vehicleByTx.get(entry.id) === field(matchedVehicle, "id")) return true;
    const blob = entrySearchBlob(entry);
    if (hashTags.length && hashTags.some(tag => entry.collection === tag || blob.includes("#" + tag))) return true;
    if (matchedRegion) {
      const [, aliases] = matchedRegion;
      if (aliases.some(alias => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(blob))) {
        return true;
      }
      // If specifically filtered for a region, keep tokens matching non-region words too
    }
    if (tokens.length && !matchedRegion) {
      return tokens.some(tok => blob.includes(tok));
    }
    return !matchedRegion && !hashTags.length && !tokens.length;
  });

  // If breakdown only (no location/timeline focus), include all spending in period unless filtered
  if (wantsBreakdown && !wantsTimeline) {
    const spendOnly = matching.filter(e => e.type === "expense");
    const byCat = new Map<string, {amountMinor: number; count: number}>();
    let totalMinor = 0;
    for (const e of spendOnly) {
      const amt = minor(e.amount);
      totalMinor += amt;
      const cat = e.category || "Uncategorized";
      const cur = byCat.get(cat) ?? {amountMinor: 0, count: 0};
      cur.amountMinor += amt;
      cur.count += 1;
      byCat.set(cat, cur);
    }
    if (matchedVehicle) {
      totalMinor = vehicleCosts(ledger, field(matchedVehicle, "id"), windowRange.start, windowRange.end, asOf);
    }
    const items = [...byCat.entries()]
      .map(([category, data]) => ({
        category,
        amountMinor: data.amountMinor,
        count: data.count,
        pct: totalMinor > 0 ? Math.round((data.amountMinor / totalMinor) * 100) : 0,
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor)
      .slice(0, 10);

    return {
      kind: "category-breakdown",
      id: "widget-" + clean.slice(0, 24).replace(/\W+/g, "-").toLowerCase(),
      title: matchedVehicle ? `${field(matchedVehicle, "name")} cost breakdown` : "Spending category breakdown",
      subtitle: `${windowRange.label} · ${spendOnly.length} expense(s)`,
      totalMinor,
      items,
    };
  }

  matching = matching
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  const dayMap = new Map<string, SpendTimelineDay>();
  const catMap = new Map<string, {amountMinor: number; count: number}>();
  const citySet = new Set<string>();
  let totalSpentMinor = 0;
  let totalInflowMinor = 0;
  let mappedCount = 0;

  for (const entry of matching) {
    const amt = minor(entry.amount);
    if (entry.type === "expense") totalSpentMinor += amt;
    else if (entry.type === "income" || entry.type === "refund") totalInflowMinor += amt;

    if (typeof entry.location?.lat === "number" && typeof entry.location?.lng === "number") mappedCount += 1;
    const city = entry.location?.city?.trim() || "";
    if (city) citySet.add(city);

    if (entry.type === "expense") {
      const cat = entry.category || "Other Expenses";
      const cur = catMap.get(cat) ?? {amountMinor: 0, count: 0};
      cur.amountMinor += amt;
      cur.count += 1;
      catMap.set(cat, cur);
    }

    const day = dayMap.get(entry.date) ?? {
      date: entry.date,
      totalSpentMinor: 0,
      cities: [],
      items: [],
    };
    if (entry.type === "expense") day.totalSpentMinor += amt;
    if (city && !day.cities.includes(city)) day.cities.push(city);
    day.items.push({
      id: entry.id,
      date: entry.date,
      note: entry.note || entry.category || entry.type,
      category: entry.category || entry.type,
      accountName: accountMap.get(entry.accountId) || "Account",
      amountMinor: amt,
      type: entry.type,
      ...(city ? {city} : {}),
      ...(entry.location?.label ? {placeLabel: entry.location.label} : {}),
      ...(entry.collection ? {collection: entry.collection} : {}),
    });
    dayMap.set(entry.date, day);
  }

  const labelTopic = matchedRegion
    ? matchedRegion[0].charAt(0).toUpperCase() + matchedRegion[0].slice(1)
    : matchedVehicle
      ? field(matchedVehicle, "name")
      : hashTags.length
        ? hashTags.map(t => "#" + t).join(" ")
        : tokens.length
          ? tokens.slice(0, 3).map(t => t.charAt(0).toUpperCase() + t.slice(1)).join(" ")
          : "Recorded";

  return {
    kind: "spend-timeline",
    id: "widget-" + Date.now().toString(36),
    title: `${labelTopic} Expense Timeline`,
    subtitle: `${windowRange.label} · ${matching.length} matching transaction(s)`,
    totalSpentMinor,
    totalInflowMinor,
    entryCount: matching.length,
    mappedCount,
    cities: [...citySet],
    categories: [...catMap.entries()]
      .map(([name, data]) => ({name, ...data}))
      .sort((a, b) => b.amountMinor - a.amountMinor)
      .slice(0, 8),
    entryIds: matching.map(e => e.id),
    days: [...dayMap.values()],
  };
}
