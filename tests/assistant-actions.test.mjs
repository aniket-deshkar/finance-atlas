import test from "node:test";
import assert from "node:assert/strict";
import {parseAssistantAction} from "../lib/assistant-actions.ts";
import {conversationMemory, removeThread, selectThread, startNewThread, withActiveTurns} from "../lib/conversation-memory.ts";
import {collectPushReminderSchedules, selectDuePushSchedules} from "../lib/push-notifications.ts";
import {blank} from "../lib/ledger.ts";

const asOf = "2026-12-16";
const ledger = blank();
ledger.categories.expense.push("Groceries");
ledger.accounts = [
  {id:"bank", name:"HDFC Savings", type:"bank", opening:0, openingDate:asOf},
  {id:"cash", name:"Cash Wallet", type:"cash", opening:0, openingDate:asOf},
  {id:"card", name:"Atlas Credit Card", type:"credit", opening:0, openingDate:asOf}
];

test("drafts a rupee expense with a named account, category and relative date without changing the ledger", () => {
  assert.deepEqual(parseAssistantAction("Please record ₹1,250.50 for groceries from HDFC yesterday", ledger, asOf), {
    kind:"transaction", type:"expense", amount:1250.5, accountId:"bank", destinationId:"", category:"Groceries", date:"2026-12-15", note:"groceries"
  });
  assert.equal(ledger.transactions.length, 0);
});

test("distinguishes transfers, card repayments and income for the transaction editor", () => {
  for (const [input, type, accountId, destinationId] of [
    ["Record a transfer of 500 from HDFC Savings to Cash Wallet", "transfer", "bank", "cash"],
    ["Log a card repayment of ₹2,200 from HDFC to Atlas Credit Card", "cardPayment", "bank", "card"],
    ["Add income of Rs. 18,000 into HDFC Savings", "income", "bank", ""],
    ["Record ₹250 as income into Cash Wallet", "income", "cash", ""]
  ]) {
    const draft = parseAssistantAction(input, ledger, asOf);
    assert.deepEqual([draft.type, draft.accountId, draft.destinationId], [type, accountId, destinationId]);
  }
});

test("requires review for missing fields and does not treat balance questions or payment requests as writes", () => {
  const draft = parseAssistantAction("Log an expense from Unknown Bank on 2026-02-31", ledger, asOf);
  assert.deepEqual([draft.amount, draft.accountId, draft.category, draft.date], [undefined, "", "", ""]);
  assert.equal(parseAssistantAction("How much did I spend yesterday?", ledger, asOf), null);
  assert.equal(parseAssistantAction("Pay my credit card", ledger, asOf), null);
  assert.equal(parseAssistantAction("Record $35 for food", ledger, asOf)?.kind, "help");
  assert.equal(parseAssistantAction("Record ₹35 and ₹70 for food", ledger, asOf)?.kind, "help");
});

test("drafts dated personal reminders and leaves missing dates for the editor", () => {
  assert.deepEqual(parseAssistantAction("Remind me to renew insurance tomorrow", ledger, asOf), {
    kind:"reminder", title:"renew insurance", date:"2026-12-17"
  });
  assert.deepEqual(parseAssistantAction("Set a reminder for the rental renewal on 23 Jan", ledger, asOf), {
    kind:"reminder", title:"the rental renewal", date:"2027-01-23"
  });
  assert.equal(parseAssistantAction("Remind me to check rent", ledger, asOf).date, "");
  assert.equal(parseAssistantAction("Remind me to pay rent every month", ledger, asOf)?.kind, "help");
  assert.equal(ledger.settings.personalReminders, undefined);
});

test("multi-thread conversation memory migrates legacy threads and switches/removes threads cleanly", () => {
  const legacyId = "11111111-1111-4111-8111-111111111111";
  const migrated = conversationMemory({
    version: 1,
    threadId: legacyId,
    turns: [{role: "user", text: "What are my savings?"}, {role: "assistant", text: "Net savings ₹28,000.00"}]
  });
  assert.equal(migrated.threadId, legacyId);
  assert.equal(migrated.threads?.length, 1);
  assert.equal(migrated.threads?.[0].title, "What are my savings?");

  const second = startNewThread(migrated);
  assert.notEqual(second.threadId, legacyId);
  assert.equal(second.turns.length, 0);
  assert.equal(second.threads?.length, 2);

  const populated = withActiveTurns(second, [{role: "user", text: "Plan trip budget"}, {role: "assistant", text: "You can save ₹20,000."}]);
  assert.equal(populated.threads?.[0].title, "Plan trip budget");

  const switched = selectThread(populated, legacyId);
  assert.equal(switched.threadId, legacyId);
  assert.equal(switched.turns[0].text, "What are my savings?");

  const afterRemove = removeThread(switched, legacyId);
  assert.equal(afterRemove.threads?.length, 1);
  assert.equal(afterRemove.turns[0].text, "Plan trip budget");
});

test("drafts approval-gated Google Workspace actions while leaving Workspace questions as Q&A", () => {
  assert.deepEqual(parseAssistantAction("Can you sync upcoming bills to Google Calendar?", ledger, asOf)?.action, "calendarSync");
  assert.deepEqual(parseAssistantAction("Sync follow-ups to Google Tasks", ledger, asOf)?.action, "tasksSync");
  assert.deepEqual(parseAssistantAction("Export my monthly report to Google Sheets", ledger, asOf)?.action, "sheetsExport");
  assert.deepEqual(parseAssistantAction("Generate a summary in Google Docs", ledger, asOf)?.action, "docsExport");
  assert.deepEqual(parseAssistantAction("Back up my encrypted vault to Google Drive", ledger, asOf)?.action, "driveBackup");
  assert.deepEqual(parseAssistantAction("Scan my Gmail for recent bank alerts", ledger, asOf)?.action, "gmailScan");
  assert.equal(parseAssistantAction("How does Gmail sync work?", ledger, asOf), null);
});

test("collects masked push reminder schedules and matches due + offset dates", () => {
  const withReminders = {
    ...ledger,
    settings: {
      ...ledger.settings,
      integrations: {calendarReminderOffsets: [0, 3]},
      personalReminders: [
        {id: "rem-due", title: "Pay rent ₹15,000", date: "2026-12-16"},
        {id: "rem-soon", title: "Renew policy ₹4,500", date: "2026-12-19"},
        {id: "rem-later", title: "Later item", date: "2026-12-28"},
      ],
    },
  };
  const masked = collectPushReminderSchedules(withReminders, asOf, {hideAmounts: true});
  assert.equal(masked.length, 3);
  assert.ok(masked.every(item => !item.title.includes("₹")));
  const due = selectDuePushSchedules(masked, asOf);
  assert.deepEqual(due.map(d => d.dueDate).sort(), ["2026-12-16", "2026-12-19"]);
});
