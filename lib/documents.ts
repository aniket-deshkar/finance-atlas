import {csvEncode, csvParse, inferStatementDateOrder, reviewStatement, statementColumns, statementMatches, type Staged, type StatementColumns} from "./files.ts";
import {field, minor, row, rows, type Ledger} from "./ledger.ts";

export type DocumentKind = "Statement" | "Tax evidence" | "Policy" | "Portfolio";
export type ExtractedDocument = {id: string; name: string; kind: DocumentKind; pages: string[]; date: string; accountId?: string;
  statementMapping?: {columns: StatementColumns; dateOrder: "day-first" | "month-first"; debitPositive: boolean}};

export function statementCsvFromText(pages: string[]) {
  const lines = pages.flatMap(page => page.split("\n"));
  // A common bank layout omits empty debit/credit cells in PDF text.
  // Reconstruct wrapped rows only when the running balance proves direction.
  const bankHeader = /(?:^|\t)Date\tDescription\tChq\/Ref\. No\.\tWithdrawal \(Dr\.\)\tDeposit \(Cr\.\)\tBalance\s*$/i;
  if (pages.some(page => page.split("\n").some(line => bankHeader.test(line)))) {
    const table = [["Date", "Description", "Debit", "Credit"]];
    let previous: number | undefined;
    let pending: {date: string; parts: string[]} | undefined;
    let inTable = false;
    let nextRow = 1;
    const value = (text: string) => {
      if (!/^(?:\d{1,3}(?:,\d{2})*,\d{3}|\d+)\.\d{2}$/.test(text)) return NaN;
      const amount = Number(text.replaceAll(",", ""));
      return Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) : NaN;
    };
    const finish = () => {
      if (!pending) return true;
      const parts = pending.parts;
      if (parts.length < 3 || previous === undefined) return false;
      const balance = value(parts.at(-1)!), amount = value(parts.at(-2)!);
      const movement = balance - previous;
      if (!Number.isFinite(balance) || !Number.isFinite(amount) || amount <= 0 || Math.abs(movement) !== amount) return false;
      const description = parts.slice(0, -2).join(" ").trim();
      if (!description) return false;
      const normalizedDate = pending.date.replace(/\s+/g, " ");
      const date = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(normalizedDate);
      const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const month = date ? months.indexOf(date[2].toLowerCase()) + 1 : 0;
      if (!date || !month) return false;
      table.push([`${date[3]}-${String(month).padStart(2, "0")}-${date[1].padStart(2, "0")}`, description,
        movement < 0 ? parts.at(-2)! : "", movement > 0 ? parts.at(-2)! : ""]);
      previous = balance;
      pending = undefined;
      return true;
    };
    for (const page of pages) {
      for (const line of page.split("\n")) {
        if (bankHeader.test(line)) {inTable = true;continue;}
        if (!inTable) continue;
        const cells = line.split("\t").map(cell => cell.trim()).filter(Boolean);
        if (!cells.length) continue;
        if (cells.some(cell => /^opening balance$/i.test(cell))) {
          if (previous !== undefined || pending) return "";
          previous = value(cells.at(-1)!);
          if (!Number.isFinite(previous)) return "";
          continue;
        }
        const start = cells.findIndex(cell => /^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}$/.test(cell));
        if (start >= 0 && (start === 0 || start === 1 && /^\d+$/.test(cells[0]))) {
          if (start !== 1 || Number(cells[0]) !== nextRow++) return "";
          if (!finish()) return "";
          pending = {date: cells[start], parts: cells.slice(start + 1)};
          if (pending.parts.length >= 3 && Number.isFinite(value(pending.parts.at(-1)!)) &&
              Number.isFinite(value(pending.parts.at(-2)!)) && !finish()) return "";
          continue;
        }
        if (/^(?:closing balance|transaction summary|end of statement)/i.test(cells.join(" "))) {
          if (!finish()) return "";
          inTable = false;continue;
        }
        if (pending) {
          pending.parts.push(...cells);
          if (pending.parts.length >= 3 && Number.isFinite(value(pending.parts.at(-1)!)) &&
              Number.isFinite(value(pending.parts.at(-2)!)) && !finish()) return "";
        }
      }
      if (inTable && pending && !finish()) return "";
      inTable = false;
    }
    return table.length > 1 ? csvEncode(table) : "";
  }
  // Some HDFC statements use private-use glyphs for digits and punctuation,
  // and split individual words with positioning spaces. Restrict this decoder
  // to its distinctive four-column transaction header.
  const hdfcHeader = lines.findIndex(line => {
    const cells = line.split("\t").map(cell => cell.replace(/[\s\0]/g, "").toUpperCase());
    return cells.length === 4 && cells[0] === "DATE&TIME" && cells[1] === "TRANSACTIONDESCRIPTION" &&
      cells[2] === "CASHPOINTS" && cells[3] === "AMOUNT";
  });
  if (hdfcHeader >= 0) {
    const table = [["Date", "Description", "Amount", "Direction"]];
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const decode = (value: string) => value.replace(/[\ue071-\ue07a]/g, char => String(char.charCodeAt(0) - 0xe071))
      .replaceAll("\ue093", ",").replaceAll("\ue094", ".").replaceAll("\uee47", ":").replaceAll("\uee6a", "+").replaceAll("\0", " ");
    for (const source of lines.slice(hdfcHeader + 1)) {
      const cells = source.split("\t");
      const dateCell = decode(cells[0] ?? "").replace(/\s/g, "");
      const date = /^(\d{1,2})([A-Za-z]{3})(\d{4}),?\d{2}:\d{2}$/.exec(dateCell);
      if (!date) {
        if (/^[\ue071-\ue07a\d]/.test((cells[0] ?? "").trim())) return "";
        break;
      }
      if (cells.length !== 3 && cells.length !== 4) return "";
      const month = months.indexOf(date[2].toLowerCase()) + 1;
      const rawAmount = decode(cells.at(-1)!).replace(/\s/g, "");
      const amount = /^(\+)?₹([\d,]+\.\d{2})$/.exec(rawAmount);
      const description = cells[1].includes("\0")
        ? cells[1].split("\0").map(part => decode(part).replace(/\s+/g, "")).filter(Boolean).join(" ")
        : decode(cells[1]).replace(/\s+/g, " ").trim();
      if (!month || !amount || !description) return "";
      table.push([`${date[3]}-${String(month).padStart(2, "0")}-${date[1].padStart(2, "0")}`, description, amount[2], amount[1] ? "CR" : "DR"]);
    }
    return table.length > 1 ? csvEncode(table) : "";
  }
  const header = lines.find(line => /date/i.test(line) && /description|narration|particulars|transaction details/i.test(line) &&
    (/amount/i.test(line) || /(?:debit|withdrawal).*(?:credit|deposit)/i.test(line)));
  if (!header) return "";
  const columns = /(?:debit|withdrawal).*(?:credit|deposit)/i.test(header);
  const table: string[][] = [columns ? ["Date","Description","Debit","Credit"] : ["Date","Description","Amount","Direction"]];
  const date = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})|\d{1,2}[ -][A-Za-z]{3,9}[ -](?:\d{4}|\d{2}))\s/;
  const columnAmount = /^(?:[₹\s]*[\d,]+(?:\.\d{1,2})?|[-—])$/;
  for (const source of lines) {
    const line = source.trim();
    const prefix = date.exec(line);
    if (!prefix) continue;
    const body = line.slice(prefix[0].length).trimStart();
    if (columns) {
      const fields = body.split(/\t+| {2,}/).map(cell => cell.trim());
      const trailing = /balance/i.test(header) ? 3 : 2;
      if (fields.length <= trailing) continue;
      const amounts = fields.splice(-trailing);
      if (!fields.length || amounts.length !== trailing || !amounts.slice(0,2).every(cell => columnAmount.test(cell))) return "";
      table.push([prefix[1],fields.join(" "),...amounts.slice(0,2).map(cell => /^[-—]$/.test(cell) ? "" : cell)]);
    } else {
      const after = /^(.+?)\s+(?:(?:INR|Rs\.?)\s*|₹\s*)?([\d,]+(?:\.\d{1,2})?)\s*\(?(DR|CR|DEBIT|CREDIT)\)?\.?\s*(?:₹?[\d,]+(?:\.\d{1,2})?)?$/i.exec(body);
      const before = /^(.+?)\s+\(?(DR|CR|DEBIT|CREDIT)\)?\.?\s*(?:(?:INR|Rs\.?)\s*|₹\s*)?([\d,]+(?:\.\d{1,2})?)$/i.exec(body);
      if (!after && !before) {
        if (/\d\.\d{2}\s*$/.test(body)) return "";
        continue;
      }
      table.push(after ? [prefix[1],after[1],after[2],after[3]] : [prefix[1],before![1],before![3],before![2]]);
    }
  }
  return table.length > 1 ? csvEncode(table) : "";
}
export function documentHints(document: ExtractedDocument) {
  const text = document.pages.join("\n");
  const lines = text.split("\n");
  const find = (pattern: RegExp) => lines.map(line => pattern.exec(line.trim())?.[1] || "").find(Boolean) || "";
  const number = (pattern: RegExp) => {
    const value = find(pattern).replaceAll(",","");
    return value && /^\d{1,10}(?:\.\d{1,2})?$/.test(value) ? Number(value) : undefined;
  };
  return {
    insurer: find(/^(?:insurer|insurance company)\s*:\s*(.{2,100})$/i),
    product: find(/^(?:product name|plan name)\s*:\s*(.{2,100})$/i),
    uin: /\b\d{3}[A-Z]\d{3}V\d{2}\d{4}\b/i.exec(text)?.[0]?.toUpperCase() || "",
    salary: number(/^(?:gross salary|total gross salary)\s*[:₹\s]+([\d,.]+)$/i),
    interest: number(/^(?:total interest|interest income)\s*[:₹\s]+([\d,.]+)$/i),
    tds: number(/^(?:total tds|total tax deducted)\s*[:₹\s]+([\d,.]+)$/i)
  };
}
export const merchantKey = (note?: string) => (note || "").trim().toLowerCase().replace(/\s+/g, " ");
export const rowKey = (line: Staged) => JSON.stringify([line.statementAccountId, line.entry.date, line.signed, merchantKey(line.entry.note)]);
const amount = (text: string) => {
  const raw = text.trim().replace(/[₹,]/g, "");
  return /^-?\d+(?:\.\d{1,2})?$/.test(raw) ? minor(Number(raw)) : NaN;
};

// Verification is intentionally restricted to a canonical export with running balances.
export function verifiedStatement(text: string, opening: number, closing: number, staged: Staged[]) {
  const [headers, ...lines] = csvParse(text);
  if (!Number.isSafeInteger(opening) || !Number.isSafeInteger(closing) ||
      headers?.map(value => value.trim().toLowerCase()).join(",") !== "date,description,debit,credit,balance" ||
      !lines.length || lines.length !== staged.length) return false;
  let running = opening;
  for (const [index, line] of lines.entries()) {
    if (line.length !== 5 || index > 0 && staged[index - 1].entry.date > staged[index].entry.date) return false;
    running += staged[index].signed;
    if (amount(line[4]) !== running) return false;
  }
  return running === closing;
}

export function statementDraft(ledger: Ledger, text: string, accountId: string, asOf: string,
  verification?: {opening: number; closing: number}, mapping?: ExtractedDocument["statementMapping"], reportIssues?: (issues: string[]) => void) {
  const {table, columns} = statementColumns(text);
  if (!mapping && columns.amount >= 0 && columns.direction < 0 && columns.debit < 0 && columns.credit < 0 &&
      !table.every(line => /(?:cr|dr)\.?$/i.test(line[columns.amount]?.trim() ?? "")))
    throw Error("This statement needs a sign convention. Open Reconciliation to map positive and negative amounts.");
  const {entries, issues} = reviewStatement(text, ledger, accountId, asOf, mapping?.dateOrder ?? inferStatementDateOrder(table, columns.date), mapping);
  if (issues.length && (!reportIssues || !entries.length)) throw Error(issues[0]);
  if (reportIssues) reportIssues(issues);
  const account = ledger.accounts.find(a => a.id === accountId);
  const automation = row(row(ledger.settings.statementAutomation)[accountId]);
  const canPost = Boolean(!issues.length && !mapping && automation.enabled && account?.type === "bank" && verification &&
    verifiedStatement(text, verification.opening, verification.closing, entries));
  return entries.map(line => {
    const description = merchantKey(line.entry.note);
    const matches = statementMatches(ledger, line).filter(t => t.date === line.entry.date && merchantKey(t.note) === description);
    const rule = rows(automation.rules).find(r => field(r, "note") === description && r.type === line.entry.type);
    const category = field(row(rule), "category");
    const allowed = line.entry.type === "income" ? ledger.categories.income : ledger.categories.expense;
    const transferLike = /transfer|payment|repay|neft|rtgs|imps|ach|autodebit|card settlement/i.test(description);
    const posted = canPost && !line.possible && !matches.length && Boolean(category) && allowed.includes(category) && !transferLike;
    return {...line, match: matches.length === 1 ? matches[0].id : "", possible: matches.length > 1 ? "review" : line.possible,
      selected: posted, entry: posted ? {...line.entry, category, source: "verified-statement"} : line.entry};
  });
}

export async function readPdf(bytes: ArrayBuffer, password: (incorrect: boolean) => Promise<string>) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdf.getDocument({data: bytes, useSystemFonts: false, isImageDecoderSupported: false,
    useWasm: false, stopAtErrors: true, maxImageSize: 4_000_000});
  task.onPassword = (update: (password: string) => void, code: number) => {
    void password(code === pdf.PasswordResponses.INCORRECT_PASSWORD).then(update, () => task.destroy()).catch(() => {});
  };
  try {
    const document = await task.promise;
    if (document.numPages > 200) throw Error("Split large PDFs into files of at most 200 pages.");
    const pages: string[] = [];
    let size = 0;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      let previous: {end:number; y:number; height:number; eol:boolean} | undefined;
      const parts: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        if (!item.str.trim()) {
          if (item.hasEOL && previous) previous.eol = true;
          continue;
        }
        const x = item.transform[4], y = item.transform[5];
        if (previous) {
          const gap = x - previous.end;
          parts.push(previous.eol || Math.abs(y - previous.y) > 2 ? "\n" : gap > Math.max(6, previous.height * .68) ? "\t" : " ");
        }
        parts.push(item.str);
        previous = {end:x + item.width, y, height:item.height, eol:item.hasEOL};
      }
      const text = parts.join("").trim();
      size += text.length;
      if (size > 750_000) throw Error("Split this PDF into smaller files.");
      pages.push(text);
      page.cleanup();
    }
    return pages;
  } finally {await task.destroy();}
}
