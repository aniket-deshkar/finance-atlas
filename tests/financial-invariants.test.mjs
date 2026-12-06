import {test} from "node:test";
import assert from "node:assert/strict";
import {addEntry, balance, blank, totals} from "../lib/ledger.ts";
import {saveTransaction} from "../lib/finance.ts";

const date = "2026-11-10";
const amounts = [1, 2, 99, 100, 101, 999999, 99999999]; // Integer paise; expected results never use production money helpers.
const bank = {id:"bank", name:"Fictional bank", type:"bank", opening:10000000, openingDate:"2026-01-01"};
const other = {id:"other", name:"Fictional savings", type:"bank", opening:5000, openingDate:"2026-01-01"};
const card = {id:"card", name:"Fictional card", type:"credit", opening:0, openingDate:"2026-01-01"};
const entry = (id, type, amount, accountId, toId = "") => ({id, type, amount, date, accountId, toId, note:id, category:type === "expense" ? "Food" : ""});

test("internal transfers conserve exact paise and never change income or spending", () => {
  for (const paise of amounts) {
    const source = {...blank(), accounts:[bank, other]};
    const before = structuredClone(source);
    const updated = addEntry(source, entry("transfer", "transfer", paise / 100, bank.id, other.id), date);
    assert.equal(balance(updated, bank, date), 1000000000 - paise, `source: ${paise} paise`);
    assert.equal(balance(updated, other, date), 500000 + paise, `destination: ${paise} paise`);
    assert.equal(balance(updated, bank, date) + balance(updated, other, date), 1000500000);
    assert.deepEqual(totals(updated, "2026-11-01", "2026-11-30", date), {income:0, spending:0, savings:0});
    assert.deepEqual(source, before, "recording a transfer must not mutate its input");
  }
});

test("card repayments move exact paise without counting the purchase twice", () => {
  for (const paise of amounts) {
    const source = {...blank(), accounts:[bank, card]};
    const purchased = addEntry(source, entry("purchase", "expense", 2 * paise / 100, card.id), date);
    const before = structuredClone(purchased);
    const repaid = saveTransaction(purchased, entry("repayment", "cardPayment", paise / 100, bank.id, card.id), date);
    assert.equal(balance(repaid, bank, date), 1000000000 - paise, `bank: ${paise} paise`);
    assert.equal(balance(repaid, card, date), paise, `card: ${paise} paise`);
    assert.deepEqual(totals(repaid, "2026-11-01", "2026-11-30", date), {income:0, spending:2 * paise, savings:-2 * paise});
    assert.deepEqual(purchased, before, "recording a repayment must not mutate its input");
  }
});
