import test from "node:test";
import assert from "node:assert/strict";
import {blank, addAccount} from "../lib/ledger.ts";
import {detectVehicleForText, estimateTax, linkTransactionToVehicle, portfolio, putFinancialRecord, vehicleAnalytics, vehicleCosts, vehicleReminders, workspaceRows} from "../lib/assets.ts";
import {statementDraft, verifiedStatement, documentHints, statementCsvFromText} from "../lib/documents.ts";
import {decodeStatementFile, detectStatementAccount, importStatement, inferStatementDateOrder, inferStatementRowSuggestion, parseStatement, reviewStatement, statementColumns, statementMatches, suggestStatementCategory} from "../lib/files.ts";
import {assistantFact, localAnswer} from "../lib/assistant.ts";
import {detectWebResearchRequest, planAssistantWidget} from "../lib/assistant-widgets.ts";
import {cachedPlaceForMerchant, decodeEncodedPolyline, withRememberedPlace} from "../lib/google-maps.ts";

const date = "2026-11-04";
const empty = () => addAccount(blank(),{id:"bank",name:"Fictional bank",type:"bank",opening:100,openingDate:"2026-04-01"});

test("wrapped bank PDF rows use running balances to prove movement direction", () => {
  const header = "No.\tDate\tDescription\tChq/Ref. No.\tWithdrawal (Dr.)\tDeposit (Cr.)\tBalance";
  const text = [header, "-\t-\tOpening Balance\t-\t-\t-\t1,000.00",
    "1\t03 Nov 2026\tFictional merchant", "purchase", "REF-1\t125.00\t875.00",
    "2\t04 Nov 2026\tFictional deposit\tREF-2\t200.00\t1,075.00", "Statement generated"].join("\n");
  const parsed = reviewStatement(statementCsvFromText([text]), empty(), "bank", date);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.entries.map(item => item.signed), [-12500, 20000]);
  assert.equal(statementCsvFromText([text.replace("1,075.00", "1,076.00")]), "");
  assert.equal(statementCsvFromText([text.replace("125.00\t875.00", "unreadable\t875.00")]), "");
});

test("HDFC encoded PDF rows preserve dates, amounts and payment review", () => {
  const encode = value => value.replace(/\d/g, digit => String.fromCharCode(0xe071 + Number(digit)))
    .replaceAll(",", "\ue093").replaceAll(".", "\ue094").split("").join(" ");
  const header = "D AT E \0 & \0 T IME\tT RAN SACT IO N \0 D ESCRIP T IO N\tCASH P O IN T S\tAMO U N T";
  const dateCell = (day, time) => encode(day) + " N ov " + encode("2026") + " \ue093 " + encode(time.slice(0, 2)) + " \uee47 " + encode(time.slice(3));
  const text = [header, dateCell("04", "12:30") + "\tC AF E\0S H O P\t" + encode("10") + "\t₹ " + encode("1,234.50"),
    dateCell("03", "10:20") + "\tP ay me n t\0R ec ei ve d\t\uee6a ₹ " + encode("500.00"), "REWARDS SUMMARY"].join("\n");
  const ledger = addAccount(blank(), {id:"card", name:"Fictional card", type:"credit", opening:0, openingDate:"2026-01-01"});
  const csv = statementCsvFromText([text]);
  const result = reviewStatement(csv, ledger, "card", date);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.entries.map(item => [item.entry.date, item.entry.amount, item.signed]), [
    ["2026-11-04", 1234.5, -123450], ["2026-11-03", 500, 50000]
  ]);
  assert.equal(result.entries[1].entry.note, "Payment Received");
  assert.equal(result.entries[1].selected, false);
  assert.equal(result.entries[1].possible, "review");
  assert.equal(statementCsvFromText([text.replace("₹ " + encode("1,234.50"), "unreadable")]), "");
});

test("local import only auto-posts verified rows classified by an exact rule", () => {
  const ledger = empty();
  ledger.settings.statementAutomation = {bank:{enabled:true,rules:[
    {note:"bakery",type:"expense",category:"Food"},
    {note:"card repayment",type:"expense",category:"Debt"}
  ]}};
  const text = "Date,Description,Debit,Credit,Balance\n2026-11-03,Bakery,12,,88\n2026-11-04,Card repayment,20,,68";
  const draft = statementDraft(ledger,text,"bank",date,{opening:10000,closing:6800});
  assert.ok(verifiedStatement(text,10000,6800,draft));
  assert.deepEqual(draft.map(line => line.selected),[true,false]);
  assert.equal(draft[0].entry.category,"Food");
  assert.deepEqual(statementDraft(ledger,text,"bank",date,{opening:10000,closing:6801}).map(line => line.selected),[false,false]);
  ledger.transactions.push({...draft[0].entry,id:"same"});
  const retry = statementDraft(ledger,text,"bank",date,{opening:10000,closing:6800});
  assert.equal(retry[0].match,"same");
  assert.equal(retry[0].selected,false);
});

test("tax estimates account for standard deduction, rebate, marginal relief, cess and TDS", () => {
  assert.equal(estimateTax(2026,127_500_000,0,0,0).modern,0);
  assert.equal(estimateTax(2026,128_500_000,0,23456,0).modernAfterTds,1_016_544);
  assert.equal(estimateTax(2025,55_000_000,0,0,0).old,0);
  assert.equal(estimateTax(2026,600_000_000,0,0,0),null);
});

test("statement mapping preserves card charges, holds ambiguous repayments, and links recorded entries", () => {
  const ledger = addAccount(empty(), {id:"card", name:"Fictional card", type:"credit", opening:0, openingDate:"2026-04-01"});
  const source = "Posted,Shop,Value\n11/03/2026,Bakery,22\n11/04/2026,Card payment,-40";
  const {columns} = statementColumns(source);
  const mapping = {columns:{...columns,date:0,note:1,amount:2}, debitPositive:true};
  const draft = parseStatement(source, ledger, "card", date, "month-first", mapping);
  assert.deepEqual(draft.map(line => [line.signed,line.entry.type,line.selected]), [[-2200,"expense",true],[4000,"refund",false]]);
  const repayment = {...draft[1].entry,type:"cardPayment",accountId:"bank",toId:"card"};
  ledger.transactions.push(repayment);
  const retry = parseStatement(source, ledger, "card", date, "month-first", mapping);
  assert.equal(retry[1].match, repayment.id);
  const saved = importStatement(ledger, retry, "card.csv", "", date, false);
  assert.equal(saved.transactions.length, 2);
  assert.equal(saved.transactions.filter(entry => entry.type === "cardPayment").length, 1);
});

test("supported text PDFs retain explicit debit and credit directions", () => {
  const text = statementCsvFromText(["Date Description Amount\n02 Nov 2026 Cafe 250.00 DR.\n04 Nov 2026 Refund 55.00 CR"]);
  assert.deepEqual(parseStatement(text, empty(), "bank", date).map(line => line.signed), [-25000,5500]);
  assert.equal(statementCsvFromText(["Date Description Amount\n02 Nov 2026 Cafe 250.00"]), "");
});

test("a recorded movement can match only one row per statement account", () => {
  const ledger = empty();
  const text = "Date,Description,Debit,Credit\n2026-11-03,Bakery,22,\n2026-11-03,Groceries,22,";
  const preview = parseStatement(text, ledger, "bank", date);
  ledger.transactions.push({...preview[0].entry,id:"recorded"});
  const duplicatedMatch = preview.map(line => ({...line,match:"recorded",selected:false}));
  assert.throws(() => importStatement(ledger, duplicatedMatch, "bank.csv", "", date, false), /same recorded entry/);
  assert.equal(ledger.transactions.length, 1);
});

test("statement review detects a preamble, encoding and date order while surfacing bad rows", () => {
  const value = "\uFEFFAccount activity\nPeriod to Nov 2026\nDate;Narration;Withdrawal Amount;Deposit Amount\n10/30/2026;Bakery;12;\n11/03/2026;Groceries;;abc\n11/04/2026;Return;;5\nTotal;;12;5";
  const text = decodeStatementFile(Uint8Array.from(Buffer.from(value, "utf16le")).buffer);
  const {table, columns} = statementColumns(text);
  assert.equal(inferStatementDateOrder(table, columns.date), "month-first");
  const checked = reviewStatement(text, empty(), "bank", date, "month-first");
  assert.deepEqual(checked.entries.map(line => [line.entry.date,line.signed]), [["2026-10-30",-1200],["2026-11-04",500]]);
  assert.equal(checked.issues.length,1);
  assert.match(checked.issues[0], /row 5/);
  assert.throws(() => parseStatement(text, empty(), "bank", date, "month-first"), /monetary amounts/);
});

test("text PDF debit and credit columns need explicit values in both positions", () => {
  const text = statementCsvFromText(["Date  Narration  Debit  Credit  Balance\n02-Nov-26\tCafe\t250.00\t-\t500.00\n04-Nov-26\tReturn\t-\t55.00\t555.00"]);
  assert.deepEqual(parseStatement(text, empty(), "bank", date).map(line => line.signed), [-25000,5500]);
  assert.equal(statementCsvFromText(["Date Narration Debit Credit Balance\n02-Nov-26\tCafe\t250.00\t500.00"]), "");
});

test("next-day postings require explicit matching and cannot be imported twice under a different type", () => {
  const ledger = empty();
  const text = "Date,Description,Debit,Credit\n2026-11-03,Bakery,12,";
  const line = parseStatement(text, ledger, "bank", date)[0];
  const recorded = {...line.entry,id:"posted",date:"2026-11-04",importRowKey:"previously-imported-row"};
  ledger.transactions.push(recorded);
  const review = parseStatement(text, ledger, "bank", date)[0];
  assert.equal(review.match,"");
  assert.equal(review.selected,false);
  assert.deepEqual(statementMatches(ledger, review).map(entry => entry.id), ["posted"]);
  assert.equal(importStatement(ledger,[{...review,match:"posted"}],"bank.csv","",date,false).transactions.length,1);
  assert.throws(() => importStatement(ledger,[{...line,entry:{...line.entry,importRowKey:"previously-imported-row"}}],
    "bank.csv","",date,false), /already been imported/);
});

test("portfolio sale updates cost basis without repricing earlier holdings; vehicle costs use unique linked entries", () => {
  let ledger = putFinancialRecord(empty(),"holdings",{id:"fund",name:"Fictional fund"});
  ledger = putFinancialRecord(ledger,"investmentEvents",{id:"buy",assetId:"fund",type:"Buy",date:"2026-11-01",units:3_000_000,amount:1500});
  ledger = putFinancialRecord(ledger,"investmentEvents",{id:"sell",assetId:"fund",type:"Sell",date:"2026-11-03",units:1_000_000,amount:750});
  ledger = putFinancialRecord(ledger,"prices",{id:"future",assetId:"fund",price:800,date:"2026-11-05"});
  const position = portfolio(ledger,date).positions[0];
  assert.equal(position.cost,1000);
  assert.equal(position.realised,250);
  assert.equal(position.worth,null);
  ledger.transactions.push({id:"fuel",type:"expense",amount:40,date,accountId:"bank",note:"Fuel"});
  ledger = putFinancialRecord(ledger,"vehicleLinks",{id:"fuel",vehicleId:"car",transactionId:"fuel"});
  assert.equal(vehicleCosts(ledger,"car","2026-11-01",date,date),4000);
});

test("Assistant references only numeric facts, and document hints are read without uploading originals", () => {
  const ledger = empty();
  const fact = assistantFact(ledger,"Accounts","accounts","2026-11",date,"bank");
  assert.deepEqual(fact.values,{liquidBalance:10000});
  assert.doesNotMatch(JSON.stringify(fact),/Fictional bank/);
  assert.deepEqual(localAnswer("What is my balance?",[fact]).references,["accounts"]);
  assert.deepEqual(localAnswer("What is my tax?",[fact]).references,[]);
  const clues = documentHints({pages:["Gross salary: 12,00,000\nTotal TDS: 4,000\nInsurer: Fictional Insurance\nProduct Name: Fictional Protection 123A045V012026"]});
  assert.equal(clues.salary,1200000);
  assert.equal(clues.tds,4000);
  assert.equal(clues.uin,"123A045V012026");
});

test("statement upload auto-detects accounts, categories, and card repayments", () => {
  let ledger = empty();
  ledger = addAccount(ledger, {id: "card1", name: "HDFC Regalia Card", type: "credit", opening: 0, openingDate: "2026-01-01", institution: "hdfc", messageEnding: "8842"});
  const bankDetection = detectStatementAccount("fictional_bank_nov.csv", "Date,Description,Withdrawal (Dr.),Deposit (Cr.)\n01 Nov 2026,Opening,0,100", ledger);
  assert.equal(bankDetection?.accountId, "bank");
  const cardDetection = detectStatementAccount("HDFC_Card_8842.pdf", "Credit Card Statement · Card ending 8842 · Minimum Amount Due", ledger);
  assert.equal(cardDetection?.accountId, "card1");
  assert.equal(cardDetection?.detectedKind, "credit");

  const csv = "Date,Description,Debit,Credit\n2026-11-02,SWIGGY INSTAMART,450,\n2026-11-03,BBPS PAYMENT RECEIVED,,5000\n2026-11-04,HDFC CARD PAYMENT,5000,";
  const cardStaged = reviewStatement(csv, ledger, "card1", date).entries;
  assert.equal(cardStaged[0].entry.category, "Food");
  const cardRepayHint = inferStatementRowSuggestion(cardStaged[1], ledger);
  assert.equal(cardRepayHint?.type, "cardPayment");
  assert.equal(cardRepayHint?.accountId, "bank");
  assert.equal(cardRepayHint?.toId, "card1");

  const bankStaged = reviewStatement(csv, ledger, "bank", date).entries;
  const bankRepayHint = inferStatementRowSuggestion(bankStaged[2], ledger);
  assert.equal(bankRepayHint?.type, "cardPayment");
  assert.equal(bankRepayHint?.accountId, "bank");
  assert.equal(bankRepayHint?.toId, "card1");
  assert.equal(suggestStatementCategory("income", "MONTHLY SALARY CREDIT", ledger.categories.income), "Paycheck");
});

test("HDFC PIXEL consolidated statement auto-detects card, parses all 9 rows, maps categories and suggests repayment", () => {
  const encode = value => value.replace(/\d/g, digit => String.fromCharCode(0xe071 + Number(digit)))
    .replaceAll(",", "\ue093").replaceAll(".", "\ue094").replaceAll(":", "\uee47").replaceAll("+", "\uee6a");
  const pages = [[
    "Consolidated Summary of your PIXEL Card(s)",
    "HDFC BANK",
    "Credit Card No.\t411111-xxxxxx-1042",
    "Credit Card No.\t652000-xxxxxx-2088",
    "Statement Date\t25 Nov 2026\tBilling Cycle\t26 Oct - 25 Nov 2026",
    "OPENING BALANCE\tPAYMENTS/CREDITS\tPURCHASES/DEBITS\tFINANCE CHARGES\tTOTAL AMOUNT DUE",
    "₹3,775.18\t₹3,775.18\t₹6,128.42\t₹0.00\t₹6,128.42",
    "TOTAL CREDIT LIMIT\tAVAILABLE CREDIT LIMIT\tMINIMUM DUE\tDUE DATE",
    "₹30,000.00\t₹23,871.58\t₹306.42\t15 Dec 2026",
    "Card no. XX1042 - Visa",
    "Domestic Transactions",
    "DATE & TIME\tTRANSACTION DESCRIPTION\tCASHPOINTS\tAMOUNT",
    "29 Oct 2026, 13:44\tBISTRO FOODS PUNE IND\t+1\t₹130.00",
    "30 Oct 2026, 12:09\tNORTHSIDE AUTOCARE FUEL PUNE IND\t₹212.48",
    "06 Nov 2026, 15:49\tMERCHANT MART PUNE IND\t+5\t₹548.00",
    "06 Nov 2026, 14:58\tWESTSIDE CLOTHING PUNE IND\t+34\t₹3,495.00",
    "10 Nov 2026, 00:00\tPayment received - Debit card\t+₹3,775.18",
    "12 Nov 2026, 13:57\tMETRO FUEL AUTOMOBILES PUNE IND\t₹202.36",
    "12 Nov 2026, 13:33\tMERCHANT MART PUNE IND\t+5\t₹580.00",
    "17 Nov 2026, 11:32\tHIGHWAY SERVICE STATION FUEL PUNE IND\t₹260.58",
    "18 Nov 2026, 14:35\tMERCHANT MART PUNE IND\t+7\t₹700.00",
    "Reward Points Summary",
    "OPENING BALANCE\tEARNED\tDISBURSED\tCLOSING BALANCE",
    "1127\t52\t1128\t51"
  ].join("\n")];

  let ledger = addAccount(blank(), {id: "bank", name: "HDFC Savings", type: "bank", opening: 20000, openingDate: "2026-01-01", institution: "hdfc"});
  ledger = addAccount(ledger, {id: "pixel1042", name: "HDFC PIXEL Visa", type: "credit", opening: 3775.18, openingDate: "2026-01-01", institution: "hdfc", messageEnding: "1042"});
  ledger = addAccount(ledger, {id: "pixel2088", name: "HDFC PIXEL RuPay", type: "credit", opening: 0, openingDate: "2026-01-01", institution: "hdfc", messageEnding: "2088"});

  const detected = detectStatementAccount("pixel_nov_2026.pdf", pages.join("\n"), ledger);
  assert.equal(detected?.accountId, "pixel1042");
  assert.equal(detected?.detectedKind, "credit");

  // Also verify PUA-encoded card digits in raw PDF text still auto-detect pixel1042
  const puaSample = pages[0].replace(/1042/g, encode("1042")).replace(/2088/g, encode("2088"));
  assert.equal(detectStatementAccount("statement.pdf", puaSample, ledger)?.accountId, "pixel1042");

  const csv = statementCsvFromText(pages);
  assert.ok(csv, "statementCsvFromText should parse plain-text HDFC PIXEL PDF");

  const reviewed = reviewStatement(csv, ledger, "pixel1042", "2026-11-25");
  assert.deepEqual(reviewed.issues, []);
  assert.equal(reviewed.entries.length, 9);
  assert.deepEqual(reviewed.entries.map(item => [item.entry.date, item.entry.note, item.signed, item.entry.category, item.selected]), [
    ["2026-10-29", "BISTRO FOODS PUNE IND", -13000, "Food", true],
    ["2026-10-30", "NORTHSIDE AUTOCARE FUEL PUNE IND", -21248, "Transportation", true],
    ["2026-11-06", "MERCHANT MART PUNE IND", -54800, "Other Expenses", true],
    ["2026-11-06", "WESTSIDE CLOTHING PUNE IND", -349500, "Clothing", true],
    ["2026-11-10", "Payment received - Debit card", 377518, "Other Expenses", false],
    ["2026-11-12", "METRO FUEL AUTOMOBILES PUNE IND", -20236, "Transportation", true],
    ["2026-11-12", "MERCHANT MART PUNE IND", -58000, "Other Expenses", true],
    ["2026-11-17", "HIGHWAY SERVICE STATION FUEL PUNE IND", -26058, "Transportation", true],
    ["2026-11-18", "MERCHANT MART PUNE IND", -70000, "Other Expenses", true]
  ]);

  const repaymentRow = reviewed.entries[4];
  assert.equal(repaymentRow.possible, "review");
  const hint = inferStatementRowSuggestion(repaymentRow, ledger);
  assert.equal(hint?.type, "cardPayment");
  assert.equal(hint?.accountId, "bank");
  assert.equal(hint?.toId, "pixel1042");

  const mapped = reviewed.entries.map((item, idx) => idx === 4 && hint
    ? {...item, possible: "", selected: true, entry: {...item.entry, type: hint.type, accountId: hint.accountId, toId: hint.toId, category: ""}}
    : item);
  const imported = importStatement(ledger, mapped, "pixel_nov_2026.pdf", "", "2026-11-25", false);
  assert.equal(imported.transactions.length, 9);
  assert.equal(imported.transactions.filter(t => t.type === "cardPayment").length, 1);
});

test("vehicle analytics computes fuel efficiency, cost per km, service remaining, PUC reminders, and TCO", () => {
  let ledger = empty();
  ledger = putFinancialRecord(ledger, "vehicles", {
    id: "veh-car",
    name: "Honda City",
    kind: "Car",
    fuelType: "Petrol",
    registrationNumber: "MH12AB1234",
    odometer: 10000,
    serviceIntervalKm: 10000,
    lastServiceOdometer: 9500,
    puc: "2026-11-20",
    insurance: "2026-12-15",
    loanId: "car-loan",
  });
  ledger.transactions.push(
    {id: "emi-1", type: "expense", amount: 15000, date: "2026-11-01", accountId: "bank", loanId: "car-loan", category: "Debt"},
    {id: "f-1", type: "expense", amount: 2000, date: "2026-11-02", accountId: "bank", category: "Transportation", note: "IOCL petrol"},
    {id: "f-2", type: "expense", amount: 3000, date: "2026-11-10", accountId: "bank", category: "Transportation", note: "Shell petrol"},
    {id: "tolls-1", type: "expense", amount: 500, date: "2026-11-12", accountId: "bank", category: "Transportation", note: "NHAI FASTag"},
  );
  ledger = linkTransactionToVehicle(ledger, {transactionId: "f-1", vehicleId: "veh-car", classification: "Fuel or charging", odometerKm: 10000, quantity: 20, unit: "L"});
  ledger = linkTransactionToVehicle(ledger, {transactionId: "f-2", vehicleId: "veh-car", classification: "Fuel or charging", odometerKm: 10450, quantity: 30, unit: "L"});
  ledger = linkTransactionToVehicle(ledger, {transactionId: "tolls-1", vehicleId: "veh-car", classification: "FASTag, tolls & parking"});

  assert.equal(workspaceRows(ledger, "vehicles")[0].odometer, 10450);
  const stats = vehicleAnalytics(ledger, "veh-car", "2026-11-01", "2026-11-30", "2026-11-15");
  assert.equal(stats.periodCost, 550000);
  assert.equal(stats.linkedLoanEmiCost, 1500000);
  assert.equal(stats.tco, 2050000);
  assert.equal(stats.avgEfficiency, 15); // 450 km / 30 L = 15.0 km/L
  assert.equal(stats.fuelUnit, "km/L");
  assert.equal(stats.serviceKmRemaining, 9050); // (9500 + 10000) - 10450
  assert.equal(stats.breakdown[0].classification, "Fuel or charging");

  const rems = vehicleReminders(ledger, "2026-11-01", "2026-12-31");
  assert.ok(rems.some(r => r.name.includes("PUC expiry")));
  assert.equal(detectVehicleForText(ledger, "Paid Rs 500 at NHAI FASTag")?.classification, "FASTag, tolls & parking");
  assert.equal(detectVehicleForText(ledger, "Paid Rs 500 at NHAI FASTag")?.vehicleId, "veh-car");

  const unlinked = linkTransactionToVehicle(ledger, {transactionId: "tolls-1", vehicleId: ""});
  assert.equal(vehicleAnalytics(unlinked, "veh-car", "2026-11-01", "2026-11-30", "2026-11-15").periodCost, 500000);
});

test("AG-UI query planner builds Europe dynamic timeline, place cache, polyline decode, and URL research detection", () => {
  let ledger = empty();
  const parisCafe = {placeId: "paris-1", label: "Cafe de Flore", city: "Paris", address: "Paris, France", lat: 48.854, lng: 2.332};
  const romeHotel = {placeId: "rome-1", label: "Hotel Artemide", city: "Rome", address: "Rome, Italy", lat: 41.901, lng: 12.492};
  const nagpurCafe = {placeId: "nag-1", label: "Corridor Seven Coffee", city: "Nagpur", address: "Dharampeth, Nagpur", lat: 21.142, lng: 79.062};

  ledger.transactions.push(
    {id: "eu-1", type: "expense", amount: 1850, date: "2026-10-12", accountId: "bank", category: "Food", note: "Espresso & lunch", collection: "europe", location: parisCafe},
    {id: "eu-2", type: "expense", amount: 14200, date: "2026-10-14", accountId: "bank", category: "Travel", note: "Stay in Rome", location: romeHotel},
    {id: "in-1", type: "expense", amount: 420, date: "2026-11-01", accountId: "bank", category: "Food", note: "Corridor Seven Coffee", location: nagpurCafe},
  );

  const europeTimeline = planAssistantWidget("Create a dynamic timeline of my expenses in Europe", ledger, "2026-11-15");
  assert.equal(europeTimeline?.kind, "spend-timeline");
  if (europeTimeline?.kind === "spend-timeline") {
    assert.equal(europeTimeline.entryCount, 2);
    assert.equal(europeTimeline.totalSpentMinor, 1605000);
    assert.deepEqual(europeTimeline.cities, ["Paris", "Rome"]);
    assert.equal(europeTimeline.days.length, 2);
    assert.equal(europeTimeline.days[0].date, "2026-10-12");
    assert.equal(europeTimeline.mappedCount, 2);
  }

  const nagpurTimeline = planAssistantWidget("Show timeline of expenses in Nagpur", ledger, "2026-11-15");
  assert.equal(nagpurTimeline?.kind, "spend-timeline");
  if (nagpurTimeline?.kind === "spend-timeline") {
    assert.equal(nagpurTimeline.entryCount, 1);
    assert.equal(nagpurTimeline.cities[0], "Nagpur");
  }

  const cachedLedger = withRememberedPlace(ledger, "Corridor Seven Coffee", nagpurCafe);
  assert.equal(cachedPlaceForMerchant(cachedLedger, "UPI/Corridor Seven Coffee")?.placeId, "nag-1");

  const poly = decodeEncodedPolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.equal(poly.length, 3);
  assert.ok(Math.abs(poly[0].lat - 38.5) < 0.001);
  assert.ok(Math.abs(poly[0].lng - (-120.2)) < 0.001);

  const web = detectWebResearchRequest("Summarize card forex fees from https://example.com/card-terms.pdf");
  assert.equal(web.wantsWeb, true);
  assert.deepEqual(web.urls, ["https://example.com/card-terms.pdf"]);
});
