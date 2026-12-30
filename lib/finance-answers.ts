import {portfolio} from "./assets.ts";
import {obligations, postedRows, sum} from "./finance.ts";
import {balance, currentMonth, dayShift, field, minor, money, monthLabel, monthShift, reportPeriod, row, rows, totals, type Entry, type Ledger} from "./ledger.ts";

export type PublicTopic = "trip-savings" | "emergency-fund" | "cash-savings" | "deposit-protection" | "budgeting";
export const publicTopicLabels: Record<PublicTopic, string> = {
  "trip-savings": "Saving for a trip in India",
  "emergency-fund": "Emergency savings in India",
  "cash-savings": "Savings accounts and deposits in India",
  "deposit-protection": "Deposit insurance in India",
  budgeting: "Household budgeting in India",
};

export function collectionTag(value: string) {
  return value.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

export function transactionTags(entry: Entry) {
  const tags: string[] = (entry.note || "").toLowerCase().match(/#[\p{L}\p{N}_-]+/gu) ?? [];
  const collection = field(entry, "collection");
  if (collection) tags.push("#" + collection);
  return [...new Set(tags)].filter(tag => !tag.startsWith("#split-"));
}

export function rememberedCollections(ledger: Ledger) {
  const known = new Map<string, Set<string>>();
  for (const item of ledger.transactions) {
    const label = field(item, "collection"), description = item.note?.trim().toLowerCase();
    if (!label || !description || item.type !== "expense") continue;
    const key = JSON.stringify([item.accountId, description]);
    const options = known.get(key) ?? new Set<string>();
    options.add(label);
    known.set(key, options);
  }
  return known;
}

export function suggestedCollection(entry: Entry, remembered: ReturnType<typeof rememberedCollections>) {
  if (entry.type !== "expense") return "";
  const merchant = (entry.note ?? "").trim().toLowerCase();
  if (!merchant) return "";
  const prior = remembered.get(JSON.stringify([entry.accountId, merchant]));
  if (prior?.size === 1) return [...prior][0];
  if (prior && prior.size > 1) return "";
  if (/\bbirthday\b/i.test(merchant)) return "birthday";
  if (/\b(?:airlines?|airways|air india|indigo airlines|irctc|booking\.com|airbnb|makemytrip)\b/i.test(merchant)) return "travel";
  return "";
}

export function publicTopic(question: string): PublicTopic | undefined {
  const search = /\b(?:search|look up|research|compare|best|rates?)\b/i.test(question);
  const saving = /\b(?:save|saving|savings|set aside|park|deposit|invest|fund|monthly)\b/i.test(question);
  if (saving && /\bemergency\b/i.test(question)) return "emergency-fund";
  if (saving && /\b(?:trip|travel|vacation|holiday)\b/i.test(question)) return "trip-savings";
  if (search && /\b(?:dicgc|deposit insurance|deposit protection)\b/i.test(question)) return "deposit-protection";
  if (search && /\b(?:budget|budgeting)\b/i.test(question)) return "budgeting";
  if (saving && (search || /\bwhere\b/i.test(question))) return "cash-savings";
}

function savingsAmount(question: string) {
  const amount = /(?:₹|\b(?:inr|rs\.?)\s*)?([\d][\d,]*(?:\.\d{1,2})?)\s*(k\b|lakhs?\b|lac\b|l\b)?/i;
  const afterVerb = new RegExp("\\b(?:save|saving|set aside|invest|put aside|park)\\s+(?:around\\s+|about\\s+|say\\s+)?" + amount.source, "i");
  const beforeFrequency = new RegExp(amount.source + "\\s*(?:per\\s+month|monthly|a\\s+month|every\\s+month)\\b", "i");
  const afterFrequency = new RegExp("\\b(?:monthly|per month)(?:\\s+(?:say|of|amount))*\\s+" + amount.source, "i");
  const recurring = beforeFrequency.exec(question) ?? afterFrequency.exec(question);
  const match = recurring ?? afterVerb.exec(question);
  if (!match) return {monthly: 0, target: 0};
  const scale = !match[2] ? 1 : match[2].toLowerCase() === "k" ? 1_000 : 100_000;
  const value = Number(match[1].replaceAll(",", "")) * scale;
  const cents = Number.isFinite(value) && value > 0 && value <= 10_000_000_000 ? Math.round(value * 100) : 0;
  return recurring ? {monthly: cents, target: 0} : {monthly: 0, target: cents};
}

export function savingsAnswer(ledger: Ledger, question: string, asOf: string, topic?: PublicTopic) {
  if (!/\b(?:save|saving|savings|set aside|park|deposit|invest|fund|monthly)\b/i.test(question)) return;
  const {monthly, target} = savingsAmount(question);
  const goals = rows(ledger.goals).filter(goal => goal.active !== false);
  const named = goals.find(goal => field(goal, "name") && question.toLowerCase().includes(field(goal, "name").toLowerCase()));
  const relevant = goals.filter(goal => topic === "emergency-fund" ? /emergency/i.test(field(goal, "name")) :
    topic === "trip-savings" && /trip|travel|holiday|vacation/i.test(field(goal, "name")));
  const goal = named ?? (relevant.length === 1 ? relevant[0] : undefined);
  if (!monthly && !target && !goal && topic !== "trip-savings" && topic !== "emergency-fund") return;
  const current = asOf.slice(0, 7);
  const periods = [1, 2, 3].map(offset => {
    const month = monthShift(current, -offset);
    const end = dayShift(monthShift(month, 1) + "-01", -1);
    const start = month + "-01";
    const history = totals(ledger, start, end, asOf);
    return history.income > 0 ? history.savings : undefined;
  }).filter((value): value is number => value !== undefined).sort((a, b) => a - b);
  const median = periods.length ? Math.round((periods[Math.floor((periods.length - 1) / 2)] + periods[Math.floor(periods.length / 2)]) / 2) : undefined;
  const due = sum(obligations(ledger, asOf, dayShift(asOf, 30), asOf).filter(item => item.impact === "out").map(item => item.amount));
  const lines = monthly ? [money(monthly) + " per month builds " + money(monthly * 6) + " in six months or " + money(monthly * 12) + " in a year before interest."] : [];
  if (median !== undefined) {
    lines.push("Your recorded median monthly savings across " + periods.length + (periods.length === 1 ? " recent completed month with income was " : " recent completed months with income was ") + money(median) + ".");
    if (monthly) lines.push(median >= monthly
      ? "That was " + money(median - monthly) + " above your proposed monthly contribution. Check that upcoming bills and any unrecorded spending fit in the remaining room."
      : "That was " + money(monthly - median) + " below your proposed contribution. Compare that gap with adjustable spending, or extend the deadline.");
  } else lines.push("Add a completed month of income and spending to compare this contribution with your recorded savings.");
  if (due) lines.push("Recorded outgoing obligations in the next 30 days total " + money(due) + ".");
  if (monthly && median !== undefined && median < monthly) {
    const lastMonth = monthShift(current, -1);
    const adjustable = /^(?:food|dining|entertainment|shopping|subscriptions|personal|clothing|gifts|travel)$/i;
    const byCategory = new Map<string, number>();
    for (const item of postedRows(ledger, lastMonth + "-01", dayShift(current + "-01", -1), asOf)) {
      if (!item.category || !adjustable.test(item.category) || (item.type !== "expense" && item.type !== "refund")) continue;
      byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + (item.type === "expense" ? item.signed : -item.signed));
    }
    const largest = [...byCategory].filter(([, spent]) => spent > 0).sort((a,b) => b[1] - a[1]).slice(0, 3);
    if (largest.length) lines.push("Review these recorded categories for optional spending last month: " +
      largest.map(([category, spent]) => category + " " + money(spent)).join(", ") + ".");
  }
  if (target || (goal && typeof goal.target === "number" && typeof goal.saved === "number")) {
    const remaining = Math.max(0, (target || minor(goal?.target)) - (typeof goal?.saved === "number" ? minor(goal.saved) : 0));
    const deadline = field(row(goal), "deadline");
    const months = deadline ? (Number(deadline.slice(0, 4)) - Number(asOf.slice(0, 4))) * 12 + Number(deadline.slice(5)) - Number(asOf.slice(5, 7)) + 1 : 0;
    lines.push((goal ? field(goal, "name") : "Your proposed goal") + " has " + money(remaining) + " left to fund.");
    if (monthly && remaining) lines.push("At that pace, allow " + Math.ceil(remaining / monthly) + " monthly contributions.");
    else if (!monthly && median && median > 0 && remaining) lines.push("At your recorded median monthly savings of " + money(median) + ", allow " + Math.ceil(remaining / median) + " monthly contributions.");
    if (remaining && deadline) {
      if (months > 0) {
        const required = Math.ceil(remaining / months);
        lines.push("To reach your recorded " + monthLabel(deadline) + " deadline, set aside " + money(required) +
          " per month including this month." + (monthly > 0 && monthly < required ? " That is " + money(required - monthly) + " more than your proposed contribution." : ""));
      } else lines.push("Your recorded " + monthLabel(deadline) + " deadline has passed. Update the target month to calculate a new schedule.");
    }
  } else if (topic === "trip-savings" || topic === "emergency-fund") lines.push("Add a target amount and month in Goals to measure progress against a deadline.");
  const accounts = ledger.accounts.filter(account => account.type === "bank" && account.openingDate <= asOf).slice(0, 5);
  const wantsAccountAdvice = topic === "trip-savings" || topic === "emergency-fund" || /\bwhere\b/i.test(question);
  if (accounts.length && wantsAccountAdvice) lines.push("Existing bank accounts you can review for a separate allocation: " +
    accounts.map(account => account.name + " (" + money(balance(ledger, account, asOf)) + " recorded)").join(", ") +
    ". Check withdrawal access, minimum balance and account terms before choosing.");
  if (topic === "emergency-fund") lines.push("Keep the portion you may need immediately in an account you can access quickly. Compare any deposit option on withdrawal delays and penalties.");
  if (topic === "trip-savings") lines.push("Match access to your booking dates. Use a flexible account for near-term payments, and compare a recurring deposit only if it matures before you need the funds.");
  const positions = portfolio(ledger, asOf).positions.filter(item => item.quantity > 0);
  if (positions.length) lines.push("You track " + positions.length + " investment holding" + (positions.length === 1 ? "" : "s") +
    ". Check price risk and redemption terms before counting holdings toward a fixed-date trip or an emergency reserve.");
  return lines.join("\n\n");
}

export function attributedAnswer(ledger: Ledger, question: string, asOf: string, previousQuestion = "") {
  const explicitCollection = /#([\p{L}\p{N}_-]{1,60})/u.exec(question)?.[1] ??
    (/\b(?:collection|event|theme)\s+["“]([^"”]{1,60})["”]/i.exec(question)?.[1]);
  const spending = /\b(?:spent|spend|spending|charges?|purchases?)\b/i.test(question);
  const card = /\b(?:credit card|my card|on (?:the|a|my) card)\b/i.test(question) && spending;
  const given = /\b(?:gave|give|given|send|sent|lent|lend|paid|transferred)\s+(?:money\s+)?(?:to\s+)?(?:my\s+)?/i.test(question);
  const recover = /\b(?:repaid|paid back|reimbursed|recovered|repayments?)\b/i.test(question);
  if (!explicitCollection && !spending && !given && !recover) return;
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}'-]+/gu)?.join(" ") ?? "";
  const normalized = " " + words(question) + " ";
  const people = [...new Set(ledger.transactions.map(item => field(item, "person").trim()).filter(Boolean))];
  const findPerson = (text: string) => {
    const normalizedText = " " + words(text) + " ";
    return people.filter(name => normalizedText.includes(" " + words(name) + " ")).sort((a,b) => b.length - a.length)[0] ||
      /\b(?:my\s+)?(brother|sister|partner|mother|father|friend)\b/i.exec(text)?.[1].toLowerCase();
  };
  const person = findPerson(question) ?? (/\b(?:he|she|they|him|her|them)\b/i.test(question) ? findPerson(previousQuestion) : undefined);
  const collection = explicitCollection ?? (!person && spending ? [...new Set(ledger.transactions.flatMap(transactionTags))]
    .filter(tag => !/^#(?:gave-to-|.+-card$|reimbursement$)/.test(tag))
    .sort((a, b) => b.length - a.length).find(tag => normalized.includes(" " + tag.slice(1).replaceAll("-", " ") + " ") ||
      normalized.includes(" " + tag.slice(1) + " "))?.slice(1) : undefined);
  if (!collection && (!person || !card && !given && !recover)) return;
  const calendarMonth = monthShift(asOf.slice(0, 7), /\blast month\b/i.test(question) ? -1 : 0);
  const {start, end} = /\b(?:this|last|calendar) month\b/i.test(question) ?
    {start: calendarMonth + "-01", end: dayShift(monthShift(calendarMonth, 1) + "-01", -1)} :
    reportPeriod(ledger, currentMonth(ledger, asOf));
  const cards = new Set(ledger.accounts.filter(account => account.type === "credit").map(account => account.id));
  const tag = collection ? "#" + collectionTag(collection) : "";
  const slug = collectionTag(person ?? "");
  const entries = postedRows(ledger, start, end, asOf).filter(item => {
    const tags = transactionTags(item);
    if (collection) return tags.includes(tag) && (item.type === "expense" || item.type === "refund");
    const tagged = card ? tags.includes("#" + slug + "-card") : given && tags.includes("#gave-to-" + slug);
    if (!tagged && (!field(item, "person") || words(field(item, "person")) !== words(person ?? ""))) return false;
    if (card) return cards.has(item.accountId) && (item.type === "expense" || item.type === "refund");
    if (recover) return !cards.has(item.accountId) && (item.type === "refund" || item.type === "income") && (item.receivableLoanId || item.category === "Money Given" || tags.includes("#reimbursement"));
    return !cards.has(item.accountId) && item.type === "expense" && (tagged || item.category === "Money Given");
  });
  const label = collection ? tag + " net spending" : person + (card ? " net card spending" : recover ? " repayments received" : " money given");
  if (!entries.length) return "I found no matching recorded entries for " + label + " from " + start + " to " + end +
    ". Add the person or collection to the relevant transactions to include them.";
  const total = sum(entries.map(item => !recover && item.type === "refund" ? -item.signed : item.signed));
  return label + " · " + money(total) + " across " + entries.length + (entries.length === 1 ? " entry" : " entries") + " from " + start + " to " + end + ".";
}
