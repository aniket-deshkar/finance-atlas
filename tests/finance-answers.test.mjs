import assert from "node:assert/strict";
import test from "node:test";
import {attributedAnswer, publicTopic, rememberedCollections, savingsAnswer, suggestedCollection, transactionTags} from "../lib/finance-answers.ts";
import {blank, importLedger} from "../lib/ledger.ts";

const row = (id, date, type, accountId, amount, details = {}) => ({id, date, type, accountId, amount, ...details});
const ledger = importLedger({...blank(),
  accounts: [
    {id:"bank", name:"Private account canary", type:"bank", opening:5000, openingDate:"2026-01-01"},
    {id:"card", name:"Card A", type:"credit", opening:0, openingDate:"2026-01-01"}
  ],
  goals: [{name:"International trip", target:150000, saved:30000, deadline:"2027-05"}],
  transactions: [
    row("pay","2026-10-05","income","bank",50000),
    row("bill","2026-10-06","expense","bank",35000,{category:"Food"}),
    row("one","2026-11-10","expense","bank",3000,{person:"Brother",category:"Money Given"}),
    row("two","2026-11-11","expense","card",2400,{person:"Brother",collection:"family-trip",note:"Airline"}),
    row("three","2026-11-12","refund","card",500,{person:"Brother",collection:"family-trip"}),
    row("repayment","2026-11-13","cardPayment","bank",9000,{person:"Brother",toId:"card"}),
    row("legacy","2026-11-14","expense","card",100,{note:"Cafe #brother-card #family-trip"})
  ]
});
const asOf = "2026-11-25";

test("a monthly savings scenario uses recorded history and a goal but public search gets only a topic", () => {
  const question = "I want to save monthly say 20000 for my international trip from Private account canary";
  const topic = publicTopic(question);
  assert.equal(topic, "trip-savings");
  assert.equal(publicTopic("Where should I park monthly savings for an emergency fund?"), "emergency-fund");
  const answer = savingsAnswer(ledger, question, asOf, topic);
  for (const result of ["20,000", "15,000", "5,000", "1,20,000", "6 monthly contributions", "Private account canary", "Food"])
    assert.ok(answer.includes(result), result);
  assert.match(answer, /May 2027 deadline, set aside ₹17,142\.86 per month/);
  const lumpSum = savingsAnswer(ledger, "How can I save ₹1.2 lakh for my international trip?", asOf, topic);
  assert.match(lumpSum, /90,000\.00 left to fund/);
  assert.doesNotMatch(lumpSum, /1,20,000\.00 per month builds/);
  assert.match(savingsAnswer(ledger, "Where can I save ₹15,000?", asOf), /Your proposed goal has ₹15,000\.00 left to fund/);
  const monthsNeeded = savingsAnswer(ledger, "How many months do I need to save 10L", asOf);
  assert.match(monthsNeeded, /10,00,000\.00 left to fund/);
  assert.match(monthsNeeded, /allow 67 monthly contributions/);
  assert.doesNotMatch(monthsNeeded, /₹10\.00 left to fund/);
  assert.doesNotMatch(monthsNeeded, /Existing bank accounts you can review/);
  assert.match(savingsAnswer(ledger, "I can save 10L per month", asOf), /10,00,000\.00 per month builds/);
  assert.equal(publicTopic("How much did I give my brother this month?"), undefined);
});

test("local attribution keeps money given, card purchases and statement payments distinct", () => {
  const first = "How much money did I give my brother this month?";
  assert.match(attributedAnswer(ledger, first, asOf), /3,000\.00/);
  const second = attributedAnswer(ledger, "How much did he spend on my credit card this month?", asOf, first);
  assert.match(second, /2,000\.00/);
  assert.doesNotMatch(second, /9,000\.00/);
  assert.match(attributedAnswer(ledger, "How much did I spend on the family trip this month?", asOf), /2,000\.00/);
  assert.deepEqual(transactionTags(ledger.transactions[2]), []);
  assert.equal(suggestedCollection(row("new","2026-11-20","expense","card",40,{note:"Airline"}), rememberedCollections(ledger)), "family-trip");
  assert.equal(suggestedCollection(row("new","2026-11-20","expense","card",40,{note:"Birthday balloons"}), rememberedCollections(ledger)), "birthday");
});
