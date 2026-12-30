import { field, type Account } from "./ledger.ts";

export type InstitutionMeta = {
  id: "hdfc" | "sbin" | "icic" | "utib" | "kkbk" | "indb" | "scbl";
  name: string;
  short: string;
  pattern: RegExp;
  creditBg: string;
  creditAccent: string;
  creditInk: string;
  debitTint: string;
  debitAccent: string;
};

export const institutions: InstitutionMeta[] = [
  {
    id: "hdfc",
    name: "HDFC Bank",
    short: "HDFC",
    pattern: /\bhdfc\b/i,
    creditBg: "linear-gradient(135deg, #003366 0%, #062144 62%, #132d5e 100%)",
    creditAccent: "#ed232a",
    creditInk: "#f4f8ff",
    debitTint: "#004c8f",
    debitAccent: "#ed232a",
  },
  {
    id: "sbin",
    name: "State Bank of India",
    short: "SBI",
    pattern: /\b(?:sbi|state bank of india)\b/i,
    creditBg: "linear-gradient(135deg, #0b4a86 0%, #092c54 64%, #0f3f72 100%)",
    creditAccent: "#38bdf8",
    creditInk: "#f3f9ff",
    debitTint: "#0b4a86",
    debitAccent: "#38bdf8",
  },
  {
    id: "icic",
    name: "ICICI Bank",
    short: "ICICI",
    pattern: /\bicici\b/i,
    creditBg: "linear-gradient(135deg, #8b1e20 0%, #4e1419 62%, #721f22 100%)",
    creditAccent: "#f06321",
    creditInk: "#fff6f4",
    debitTint: "#9c2427",
    debitAccent: "#f06321",
  },
  {
    id: "utib",
    name: "Axis Bank",
    short: "Axis",
    pattern: /\baxis\b/i,
    creditBg: "linear-gradient(135deg, #7f163d 0%, #430c22 65%, #651232 100%)",
    creditAccent: "#e85d88",
    creditInk: "#fff5f9",
    debitTint: "#8b1d45",
    debitAccent: "#e85d88",
  },
  {
    id: "kkbk",
    name: "Kotak Mahindra Bank",
    short: "Kotak",
    pattern: /\bkotak\b/i,
    creditBg: "linear-gradient(135deg, #0c2240 0%, #081529 62%, #241827 100%)",
    creditAccent: "#ed1c24",
    creditInk: "#f6f8fc",
    debitTint: "#0c2240",
    debitAccent: "#ed1c24",
  },
  {
    id: "indb",
    name: "IndusInd Bank",
    short: "IndusInd",
    pattern: /\bindusind\b/i,
    creditBg: "linear-gradient(135deg, #651b26 0%, #370e15 62%, #521821 100%)",
    creditAccent: "#d49a4c",
    creditInk: "#fdf7f4",
    debitTint: "#6e1b26",
    debitAccent: "#d49a4c",
  },
  {
    id: "scbl",
    name: "Standard Chartered",
    short: "StanChart",
    pattern: /\bstandard chartered\b/i,
    creditBg: "linear-gradient(135deg, #0a3c4a 0%, #09252f 60%, #0b4a3e 100%)",
    creditAccent: "#00a86b",
    creditInk: "#f2fbf8",
    debitTint: "#0a3c4a",
    debitAccent: "#00a86b",
  },
];

export const institutionOptions = [...institutions.map(({ id, name }) => ({ id, name })), { id: "generic", name: "Other institution" }];

export const networkOptions = [
  { id: "visa", name: "Visa" },
  { id: "mastercard", name: "Mastercard" },
  { id: "rupay", name: "RuPay" },
  { id: "amex", name: "American Express" },
  { id: "generic", name: "Other network" },
];

export function institutionFor(account?: Partial<Account> | null): InstitutionMeta | undefined {
  if (!account || account.type === "cash") return undefined;
  const id = field(account, "institution");
  if (id === "generic") return undefined;
  if (id) return institutions.find(item => item.id === id);
  const name = account.name ?? "";
  return institutions.find(item => item.pattern.test(name));
}

export function networkFor(account?: Partial<Account> | null) {
  if (!account) return undefined;
  const id = field(account, "network");
  if (id === "generic") return undefined;
  if (id) return networkOptions.find(item => item.id === id && item.id !== "generic");
  const name = account.name ?? "";
  return networkOptions.find(
    item =>
      item.id &&
      item.id !== "generic" &&
      (new RegExp("\\b" + item.id + "\\b", "i").test(name) || (item.id === "amex" && /\bamerican express\b/i.test(name)))
  );
}
