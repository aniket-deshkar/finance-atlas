import {field, minor, row, rows, validDate, type Ledger, type Row} from "./ledger.ts";
import {hasReversal} from "./ledger.ts";

export const workspaceRows = (ledger: Ledger, bucket: string) => rows(row(ledger.settings.financialRecords)[bucket]);
export function putFinancialRecord(ledger: Ledger, bucket: string, item: Row): Ledger {
  const existing = workspaceRows(ledger, bucket);
  return {...ledger, settings: {...ledger.settings, financialRecords: {...row(ledger.settings.financialRecords),
    [bucket]: [...existing.filter(value => value.id !== item.id), item]}}};
}

export function financialYear(date: string) {return Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);}
export const yearRange = (year: number) => ({start: year + "-04-01", end: (year + 1) + "-03-31"});
export const yearLabel = (year: number) => String(year) + "–" + String(year + 1).slice(-2);

function brackets(income: number, table: number[][]) {
  return Math.round(table.reduce((tax, [start, rate], index) =>
    tax + Math.max(0, Math.min(income, (table[index + 1]?.[0] ?? Infinity) * 100) - start * 100) * rate / 100, 0));
}

export function estimateTax(year: number, salary: number, interest: number, tds: number, deductions: number) {
  if (![2025, 2026].includes(year) || salary + interest > 500_000_000) return null;
  const oldBase = Math.max(0, salary - Math.min(salary, 5_000_000) + interest - deductions);
  const newBase = Math.max(0, salary - Math.min(salary, 7_500_000) + interest);
  const oldBeforeRebate = brackets(oldBase, [[250000, 5], [500000, 20], [1000000, 30]]);
  const newBeforeRebate = brackets(newBase, [[400000, 5], [800000, 10], [1200000, 15], [1600000, 20], [2000000, 25], [2400000, 30]]);
  const old = Math.round((oldBase <= 50_000_000 ? Math.max(0, oldBeforeRebate - 1_250_000) : oldBeforeRebate) * 1.04);
  const adjusted = newBase <= 120_000_000 ? Math.max(0, newBeforeRebate - 6_000_000) : Math.min(newBeforeRebate, newBase - 120_000_000);
  const modern = Math.round(adjusted * 1.04);
  return {old, modern, oldAfterTds: old - tds, modernAfterTds: modern - tds};
}

export function taxFigures(ledger: Ledger, year: number, asOf: string) {
  const {start, end} = yearRange(year);
  const inputs = workspaceRows(ledger, "tax").find(item => item.year === year) || {};
  const seen = ledger.transactions.filter(t => t.type === "income" && t.date >= start && t.date <= end && t.date <= asOf && !hasReversal(ledger, t.id, asOf));
  const ledgerSalary = seen.filter(t => t.category === "Paycheck").reduce((total, t) => total + minor(t.amount), 0);
  const ledgerInterest = seen.filter(t => t.category === "Interest").reduce((total, t) => total + minor(t.amount), 0);
  const salary = Number(inputs.salary) || 0, interest = inputs.interest === undefined ? ledgerInterest : Number(inputs.interest), tds = Number(inputs.tds) || 0;
  return {salary, interest, tds, ledgerSalary, ledgerInterest, inputs, estimate: inputs.salary === undefined || inputs.eligible !== true
    ? null : estimateTax(year, salary, interest, tds, Number(inputs.deductions) || 0)};
}

const fixedUnits = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 0;
export const unitsScale = 1_000_000;
export function portfolio(ledger: Ledger, asOf: string) {
  const positions = workspaceRows(ledger, "holdings").map(asset => {
    let quantity = 0, cost = 0, realised = 0, dividends = 0, invalid = false;
    const events = workspaceRows(ledger, "investmentEvents").filter(t => t.assetId === asset.id && field(t,"date") <= asOf)
      .sort((a,b) => field(a,"date").localeCompare(field(b,"date")));
    for (const event of events) {
      const amount = Math.max(0, Number(event.amount) || 0), units = fixedUnits(event.units);
      if (event.type === "Dividend") {dividends += amount;continue;}
      if (event.type === "Buy" && units) {quantity += units;cost += amount;continue;}
      if (event.type === "Sell" && units && units <= quantity) {
        const basis = units === quantity ? cost : Math.round(cost * units / quantity);
        quantity -= units;cost -= basis;realised += amount - basis;
      } else invalid = true;
    }
    const quote = workspaceRows(ledger, "prices").filter(q => q.assetId === asset.id && validDate(field(q,"date")) &&
      field(q,"date") <= asOf && Number(q.price) > 0).sort((a,b) => field(b,"date").localeCompare(field(a,"date"))).at(0);
    return {asset, quantity, cost, realised, dividends, invalid, quote, worth: quote ? Math.round(quantity * Number(quote.price) / unitsScale) : null};
  });
  return {positions, invested: positions.reduce((sum, item) => sum + item.cost, 0),
    marketValue: positions.reduce((sum, item) => sum + (item.worth ?? 0), 0),
    valuedCount: positions.filter(item => item.quantity > 0 && item.worth !== null).length};
}

export const vehicleExpenseClassifications = [
  "Fuel or charging",
  "FASTag, tolls & parking",
  "Service & repairs",
  "Insurance & PUC",
  "Road tax & challan",
  "Tyres, battery & accessories",
  "Loan EMI",
  "Other",
] as const;
export type VehicleExpenseClassification = (typeof vehicleExpenseClassifications)[number];

export function normalizeVehicleClassification(value?: string): VehicleExpenseClassification {
  const clean = (value || "").trim();
  if ((vehicleExpenseClassifications as readonly string[]).includes(clean)) return clean as VehicleExpenseClassification;
  if (clean === "Service") return "Service & repairs";
  if (clean === "Insurance") return "Insurance & PUC";
  if (clean === "Loan payment") return "Loan EMI";
  return "Other";
}

export function linkTransactionToVehicle(
  ledger: Ledger,
  input: {
    transactionId: string;
    vehicleId: string;
    classification?: string;
    odometerKm?: number;
    quantity?: number;
    unit?: "L" | "kWh" | "";
  }
): Ledger {
  const links = workspaceRows(ledger, "vehicleLinks");
  if (!input.vehicleId) {
    return {
      ...ledger,
      settings: {
        ...ledger.settings,
        financialRecords: {
          ...row(ledger.settings.financialRecords),
          vehicleLinks: links.filter(item => item.transactionId !== input.transactionId && item.id !== input.transactionId),
        },
      },
    };
  }
  const tx = ledger.transactions.find(t => t.id === input.transactionId && ["expense", "refund"].includes(t.type));
  if (!tx) throw new Error("Choose a recorded expense or refund.");
  const classification = normalizeVehicleClassification(input.classification);
  const odometerKm = Number(input.odometerKm);
  const quantity = Number(input.quantity);
  const nextLink: Row = {
    id: input.transactionId,
    transactionId: input.transactionId,
    vehicleId: input.vehicleId,
    classification,
    ...(Number.isFinite(odometerKm) && odometerKm > 0 ? {odometerKm: Math.round(odometerKm)} : {}),
    ...(Number.isFinite(quantity) && quantity > 0 ? {quantity: Number(quantity.toFixed(2)), unit: input.unit === "kWh" ? "kWh" : "L"} : {}),
  };

  let next = putFinancialRecord(ledger, "vehicleLinks", nextLink);
  const vehicles = workspaceRows(next, "vehicles");
  const targetVehicle = vehicles.find(v => v.id === input.vehicleId);
  if (targetVehicle && Number.isFinite(odometerKm) && odometerKm > 0) {
    const roundedOdo = Math.round(odometerKm);
    const updatedVehicle: Row = {
      ...targetVehicle,
      odometer: Math.max(Number(targetVehicle.odometer) || 0, roundedOdo),
      ...(classification === "Service & repairs"
        ? {lastServiceOdometer: Math.max(Number(targetVehicle.lastServiceOdometer) || 0, roundedOdo)}
        : {}),
    };
    next = putFinancialRecord(next, "vehicles", updatedVehicle);
  }
  return next;
}

export function vehicleCosts(ledger: Ledger, id: string, start: string, end: string, asOf: string) {
  const transactionIds = new Set(workspaceRows(ledger, "vehicleLinks").filter(row => row.vehicleId === id).map(row => row.transactionId));
  return ledger.transactions.filter(t => transactionIds.has(t.id) && t.date >= start && t.date <= end && t.date <= asOf &&
    !t.reversesId && !hasReversal(ledger, t.id, asOf))
    .reduce((sum, t) => sum + (t.type === "expense" ? minor(t.amount) : t.type === "refund" ? -minor(t.amount) : 0), 0);
}

export function vehicleAnalytics(ledger: Ledger, id: string, start: string, end: string, asOf: string) {
  const vehicle = workspaceRows(ledger, "vehicles").find(v => v.id === id);
  const links = workspaceRows(ledger, "vehicleLinks").filter(l => l.vehicleId === id);
  const linkByTxId = new Map(links.map(l => [field(l, "transactionId"), l]));
  const breakdownMap = new Map<VehicleExpenseClassification, number>();
  let periodCost = 0;
  let lifetimeCost = 0;
  const recentLinks: {link: Row; transaction: Ledger["transactions"][number]; signedMinor: number; classification: VehicleExpenseClassification}[] = [];

  for (const tx of ledger.transactions) {
    const link = linkByTxId.get(tx.id);
    if (!link || tx.date > asOf || tx.reversesId || hasReversal(ledger, tx.id, asOf)) continue;
    if (tx.type !== "expense" && tx.type !== "refund") continue;
    const signedMinor = tx.type === "expense" ? minor(tx.amount) : -minor(tx.amount);
    const classification = normalizeVehicleClassification(field(link, "classification"));
    lifetimeCost += signedMinor;
    if (tx.date >= start && tx.date <= end) periodCost += signedMinor;
    breakdownMap.set(classification, (breakdownMap.get(classification) ?? 0) + signedMinor);
    recentLinks.push({link, transaction: tx, signedMinor, classification});
  }

  recentLinks.sort((a, b) => b.transaction.date.localeCompare(a.transaction.date));

  const loanId = vehicle ? field(vehicle, "loanId") : "";
  const linkedLoanEmiCost = loanId
    ? ledger.transactions
      .filter(tx => tx.loanId === loanId && tx.type === "expense" && !linkByTxId.has(tx.id) && tx.date <= asOf && !tx.reversesId && !hasReversal(ledger, tx.id, asOf))
      .reduce((sum, tx) => sum + minor(tx.amount), 0)
    : 0;

  const breakdown = [...breakdownMap.entries()]
    .filter(([, amount]) => amount !== 0)
    .map(([classification, amount]) => ({classification, amount}))
    .sort((a, b) => b.amount - a.amount);

  const odoCheckpoints = recentLinks
    .filter(item => Number(item.link.odometerKm) > 0 && item.transaction.type === "expense")
    .map(item => ({
      date: item.transaction.date,
      odometerKm: Number(item.link.odometerKm),
      quantity: Number(item.link.quantity) || 0,
      unit: field(item.link, "unit") || (vehicle && field(vehicle, "fuelType") === "EV" ? "kWh" : "L"),
      classification: item.classification,
      amountMinor: item.signedMinor,
    }))
    .sort((a, b) => a.odometerKm - b.odometerKm || a.date.localeCompare(b.date));

  const trackedDistanceKm = odoCheckpoints.length >= 2
    ? odoCheckpoints[odoCheckpoints.length - 1].odometerKm - odoCheckpoints[0].odometerKm
    : 0;

  const fuelCheckpoints = odoCheckpoints.filter(c => c.classification === "Fuel or charging" && c.quantity > 0);
  let fuelDistanceKm = 0;
  let fuelConsumed = 0;
  if (fuelCheckpoints.length >= 2) {
    fuelDistanceKm = fuelCheckpoints[fuelCheckpoints.length - 1].odometerKm - fuelCheckpoints[0].odometerKm;
    fuelConsumed = fuelCheckpoints.slice(1).reduce((sum, item) => sum + item.quantity, 0);
  }
  const avgEfficiency = fuelDistanceKm > 0 && fuelConsumed > 0 ? Number((fuelDistanceKm / fuelConsumed).toFixed(1)) : null;
  const fuelUnit = (vehicle && field(vehicle, "fuelType") === "EV") || fuelCheckpoints[0]?.unit === "kWh" ? "km/kWh" : "km/L";
  const runningCostPerKmMinor = trackedDistanceKm > 0
    ? Math.round((lifetimeCost) / trackedDistanceKm)
    : null;

  const intervalKm = Number(vehicle?.serviceIntervalKm) || 0;
  const lastServiceOdo = Number(vehicle?.lastServiceOdometer) || 0;
  const currentOdo = Number(vehicle?.odometer) || 0;
  const serviceKmRemaining = intervalKm > 0 && currentOdo > 0
    ? (lastServiceOdo + intervalKm) - currentOdo
    : null;

  return {
    periodCost,
    lifetimeCost,
    linkedLoanEmiCost,
    tco: lifetimeCost + linkedLoanEmiCost,
    breakdown,
    trackedDistanceKm,
    avgEfficiency,
    fuelUnit,
    runningCostPerKmMinor,
    serviceKmRemaining,
    recentLinks: recentLinks.slice(0, 25),
  };
}

export function vehicleReminders(ledger: Ledger, start: string, end: string) {
  return workspaceRows(ledger, "vehicles").flatMap(vehicle =>
    ([
      ["insurance", "Insurance renewal"],
      ["puc", "PUC expiry"],
      ["service", "Vehicle service"],
      ["registration", "Registration renewal"],
    ] as const).flatMap(([key, label]) => {
      const date = field(vehicle, key);
      return validDate(date) && date >= start && date <= end ?
        [{id: field(vehicle, "id") + ":" + key, date, name: field(vehicle, "name") + " · " + label}] : [];
    })
  ).sort((a, b) => a.date.localeCompare(b.date));
}

const vehicleMerchantClassificationPatterns: {classification: VehicleExpenseClassification; pattern: RegExp}[] = [
  {classification: "FASTag, tolls & parking", pattern: /\b(?:fastag|nhai|ihmcl|netc\s*fastag|toll\s*(?:plaza|tax)?|park\+|valet|parking)\b/i},
  {classification: "Fuel or charging", pattern: /\b(?:iocl|indian\s*oil|bpcl|bharat\s*petro\w*|hpcl|hindustan\s*petro\w*|shell\s*(?:india|petrol)?|nayara|jio[-\s]*bp|petrol|diesel|cng|fuel\s*(?:pump|station)|ev\s*charg\w*|tata\s*power\s*ez|statiq|ather\s*grid|chargemod)\b/i},
  {classification: "Service & repairs", pattern: /\b(?:gomechanic|cars24\s*service|pitstop|car\s*(?:service|repair|wash)|bike\s*(?:service|repair)|service\s*(?:cent(?:re|er)|station)|autocare|auto\s*mobiles?|wheel\s*align|workshop)\b/i},
  {classification: "Insurance & PUC", pattern: /\b(?:motor\s*insurance|car\s*insurance|bike\s*insurance|two[-\s]*wheeler\s*insurance|puc\b|pollution\s*(?:check|certificate)|acko|digit\s*insurance|icici\s*lombard|hdfc\s*ergo|bajaj\s*allianz)\b/i},
  {classification: "Road tax & challan", pattern: /\b(?:echallan|e-challan|parivahan|vahan|traffic\s*challan|road\s*tax|rto\s*(?:fee|tax))\b/i},
  {classification: "Tyres, battery & accessories", pattern: /\b(?:mrf\s*tyre|apollo\s*tyre|ceat|bridgestone|jk\s*tyre|amaron|exide|car\s*accessor\w*)\b/i},
];

export function detectVehicleExpenseClassification(text: string): VehicleExpenseClassification | "" {
  for (const rule of vehicleMerchantClassificationPatterns) {
    if (rule.pattern.test(text)) return rule.classification;
  }
  return "";
}

export function detectVehicleForText(
  ledger: Ledger,
  text: string
): {vehicleId: string; classification: VehicleExpenseClassification} | null {
  const vehicles = workspaceRows(ledger, "vehicles");
  if (!vehicles.length || !text.trim()) return null;

  const lower = text.toLowerCase();
  const compact = text.toUpperCase().replace(/[^A-Z0-9]/g, "");

  // 1. Learned vehicle merchant rules
  const learned = rows(ledger.settings.vehicleMerchantRules);
  for (const rule of learned) {
    const key = field(rule, "note").trim().toLowerCase();
    const vehicleId = field(rule, "vehicleId");
    if (key && vehicleId && lower.includes(key) && vehicles.some(v => v.id === vehicleId)) {
      return {vehicleId, classification: normalizeVehicleClassification(field(rule, "classification"))};
    }
  }

  const detectedClass = detectVehicleExpenseClassification(text);

  // 2. Match explicit plate/registration number or vehicle name
  const plateOrNameMatches = vehicles.filter(v => {
    const plate = field(v, "registrationNumber").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (plate.length >= 5 && compact.includes(plate)) return true;
    const name = field(v, "name").trim().toLowerCase();
    const tokens = name.split(/[^a-z0-9]+/).filter(t => t.length >= 3);
    return name.length >= 3 && (lower.includes(name) || (tokens.length >= 2 && tokens.every(t => lower.includes(t))));
  });
  if (plateOrNameMatches.length === 1) {
    return {
      vehicleId: field(plateOrNameMatches[0], "id"),
      classification: detectedClass || "Other",
    };
  }

  // 3. Auto-assign to sole vehicle when the text is clearly a vehicle expense
  if (detectedClass && vehicles.length === 1) {
    return {
      vehicleId: field(vehicles[0], "id"),
      classification: detectedClass,
    };
  }

  return null;
}

export function withVehicleRuleLearned(
  ledger: Ledger,
  note: string,
  vehicleId: string,
  classification: string
): Ledger {
  const key = note.split(/[·|#]/)[0].trim().toLowerCase().slice(0, 120);
  if (!key || !vehicleId) return ledger;
  const existing = rows(ledger.settings.vehicleMerchantRules).filter(r => field(r, "note").toLowerCase() !== key);
  return {
    ...ledger,
    settings: {
      ...ledger.settings,
      vehicleMerchantRules: [
        ...existing.slice(-150),
        {note: key, vehicleId, classification: normalizeVehicleClassification(classification)},
      ],
    },
  };
}
