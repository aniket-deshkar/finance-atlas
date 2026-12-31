import {test} from "node:test";
import assert from "node:assert/strict";
import {blank} from "../lib/ledger.ts";
import {putFinancialRecord, workspaceRows} from "../lib/assets.ts";
import {mapTransactionMessage, matchingMessageAccount, recordMessage, recordedMessageFingerprints} from "../lib/message-import.ts";
import {extractGmailAttachments, extractGmailMessageText} from "../lib/google-workspace.ts";
import {addSavedPdfPassword, candidatePdfPasswords, removeSavedPdfPassword, savedPdfPasswords, unlockPdfWithSavedPasswords} from "../lib/pdf-passwords.ts";
import {gmailAutoLog, gmailReviewQueue, resolveGmailQueueItem, runGmailAutopilotOnLedger} from "../lib/gmail-autopilot.ts";
import {scrubMailForClassifier} from "../lib/mail-classifier.ts";

test("maps synthetic Indian account and card alerts, excludes balances and distinguishes refunds", async () => {
  const hdfc = await mapTransactionMessage({body:"Rs. 1,240.00 spent on HDFC Bank Card XX0427 at Example Cafe on 26-Nov-26. Avl limit INR 9,400.20."});
  assert.equal(hdfc.amount, "1240.00");
  assert.equal(hdfc.type, "expense");
  assert.equal(hdfc.date, "2026-11-26");
  assert.equal(hdfc.accountHint, "0427");
  assert.equal(hdfc.accountKind, "credit");
  assert.equal(hdfc.paymentMode, "Credit card");
  assert.ok(!JSON.stringify(hdfc).includes("Example Cafe"));
  const icici = await mapTransactionMessage({body:"ICICI Bank A/c XX0427 debited by INR 700.00 via UPI. Avl Bal INR 2,211.90.", receivedAt:"2026-11-25T21:30:00.000Z"});
  assert.equal(icici.amount, "700.00");
  assert.equal(icici.date, "2026-11-26");
  assert.equal(icici.paymentMode, "UPI");
  assert.equal(icici.dateFromInbox, true);
  assert.equal((await mapTransactionMessage({body:"SBI Card XXXX4081: INR 82.50 refunded on 21/11/26."})).type,"refund");
  assert.equal((await mapTransactionMessage({body:"Axis Bank A/c XX8090 debited INR 700.00 via NEFT transfer."})).needsTypeReview,true);
});

test("ignores unsafe or unsettled messages and matches only a unique account ending", async () => {
  for (const body of ["OTP 123456 for INR 80 debited", "Security code 111222 for INR 80 debited", "Bank: INR 88 payment due", "INR 500 debited but pending", "INR 80 debited then INR 200 debited", "Personal text 100", "INR 200 debited then reversed", "INR 500 was not debited"]) {
    assert.equal(await mapTransactionMessage({body}),undefined);
  }
  const draft = await mapTransactionMessage({body:"Kotak A/c XX0813 debited Rs.200.00 on 26/11/2026. https://bank.example/details"});
  const accounts = [{id:"bank",type:"bank",messageEnding:"0813"},{id:"card",type:"credit",messageEnding:"0813"}];
  assert.equal(matchingMessageAccount(accounts,draft).id,"bank");
  assert.equal(matchingMessageAccount([...accounts,{id:"other",type:"bank",messageEnding:"0813"}],draft),undefined);
});

test("stores only a replay fingerprint after a successful ledger update", async () => {
  const parts = {body:"INR 222.00 credited to Bank account XX2591. https://bank.example/token-a"};
  const first = await mapTransactionMessage(parts);
  const copy = await mapTransactionMessage({body:"  INR 222.00  credited to Bank account XX2591. https://bank.example/token-b"});
  assert.equal(first.fingerprint,copy.fingerprint);
  const ledger = blank();
  assert.throws(() => recordMessage(ledger, first.fingerprint, () => {throw Error("Invalid transaction");}), /Invalid transaction/);
  assert.deepEqual(recordedMessageFingerprints(ledger), []);
  const saved = recordMessage(ledger,first.fingerprint,() => ledger);
  assert.deepEqual(recordedMessageFingerprints(saved), [first.fingerprint]);
  assert.ok(!JSON.stringify(saved).includes("2591"));
  assert.throws(() => recordMessage(saved,copy.fingerprint,() => saved),/already linked/);
});

test("extracts base64url Gmail alert text for transaction parsing", async () => {
  const sample = "HDFC Bank Card XX1234 spent Rs. 450.00 on 26-Nov-26 via UPI.";
  const b64url = Buffer.from(sample, "utf8").toString("base64url");
  const text = extractGmailMessageText({
    mimeType: "multipart/alternative",
    parts: [{mimeType: "text/plain", body: {data: b64url}}],
  });
  assert.equal(text, sample);
  const parsed = await mapTransactionMessage({body: text});
  assert.equal(parsed?.amount, "450.00");
  assert.equal(parsed?.accountHint, "1234");
});

test("extracts safe PDF/CSV statement attachment metadata and skips oversized or unsupported parts", () => {
  const attachments = extractGmailAttachments({
    mimeType: "multipart/mixed",
    parts: [
      {filename: "HDFC_Statement_Dec2026.pdf", mimeType: "application/pdf", body: {attachmentId: "att-1", size: 245_000}},
      {filename: "tx.csv", mimeType: "text/csv", body: {attachmentId: "att-2", size: 4200}},
      {filename: "malware.exe", mimeType: "application/octet-stream", body: {attachmentId: "att-3", size: 1000}},
      {filename: "huge.pdf", mimeType: "application/pdf", body: {attachmentId: "att-4", size: 15_000_000}},
    ],
  }, {messageId: "msg-1", subject: "Monthly e-Statement", receivedAt: "2026-12-16T08:00:00.000Z"});

  assert.equal(attachments.length, 2);
  assert.equal(attachments[0].filename, "HDFC_Statement_Dec2026.pdf");
  assert.equal(attachments[0].attachmentId, "att-1");
  assert.equal(attachments[0].subject, "Monthly e-Statement");
  assert.equal(attachments[1].filename, "tx.csv");
});

test("hands-free PDF unlock tries matching saved passwords in order and signals locked PDF when exhausted", async () => {
  let ledger = blank();
  ledger.accounts = [
    {id: "hdfc-1", name: "HDFC Bank", type: "bank", opening: 0, openingDate: "2026-01-01"},
    {id: "icici-1", name: "ICICI Card", type: "credit", opening: 0, openingDate: "2026-01-01"},
  ];
  ledger = addSavedPdfPassword(ledger, {label: "ICICI DOB", password: "wrong-pass", accountId: "icici-1", matchHint: "icici"});
  ledger = addSavedPdfPassword(ledger, {label: "HDFC CustID", password: "hdfc-secret", accountId: "hdfc-1", matchHint: "hdfc"});
  assert.equal(savedPdfPasswords(ledger).length, 2);

  const ordered = candidatePdfPasswords(ledger, {accountId: "hdfc-1", filename: "HDFC_Dec2026.pdf"});
  assert.deepEqual(ordered, ["hdfc-secret", "wrong-pass"]);

  const unlocked = await unlockPdfWithSavedPasswords(new ArrayBuffer(8), ordered, undefined, async (_bytes, onPwd) => {
    const firstTry = await onPwd(false);
    if (firstTry !== "hdfc-secret") return onPwd(true);
    return ["HDFC statement text"];
  });
  assert.equal(unlocked.autoUnlocked, true);
  assert.deepEqual(unlocked.pages, ["HDFC statement text"]);

  await assert.rejects(
    () => unlockPdfWithSavedPasswords(new ArrayBuffer(8), ["wrong-only"], undefined, async (_bytes, onPwd) => {
      await onPwd(false);
      return onPwd(true);
    }),
    /PDF_PASSWORD_REQUIRED/
  );

  const afterRemove = removeSavedPdfPassword(ledger, savedPdfPasswords(ledger)[0].id);
  assert.equal(savedPdfPasswords(afterRemove).length, 1);
});

test("Gmail autopilot auto-posts mapped alerts with Transaction ID, queues clarifications, learns rules, and flags irrelevant mail", async () => {
  const asOf = "2026-12-20";
  let ledger = blank();
  ledger.accounts = [
    {id: "hdfc-1", name: "HDFC Savings", type: "bank", institution: "hdfc", messageEnding: "1234", opening: 10000, openingDate: "2026-01-01"},
    {id: "icici-card", name: "ICICI Coral", type: "credit", institution: "icici", messageEnding: "5678", opening: 0, openingDate: "2026-01-01"},
  ];

  const firstRun = await runGmailAutopilotOnLedger({
    ledger,
    asOf,
    messages: [
      {
        id: "m-swiggy",
        subject: "HDFC Bank UPI alert",
        body: "INR 420.00 debited from A/c XX1234 at Swiggy on 18-12-2026. UPI Ref 432109876543.",
        receivedAt: "2026-12-18T10:00:00.000Z",
      },
      {
        id: "m-unknown-merchant",
        subject: "HDFC Bank debit alert",
        body: "Rs. 950.00 debited from A/c XX1234 at Acme Fitness Club on 19-12-2026 via UPI. RRN 111222333444.",
        receivedAt: "2026-12-19T10:00:00.000Z",
      },
      {
        id: "m-promo",
        subject: "Upgrade your credit card limit",
        body: "Pre-approved cashback offer on your ICICI credit card! Rs. 5,000 bonus.",
        receivedAt: "2026-12-19T12:00:00.000Z",
      },
      {
        id: "m-failed",
        subject: "Transaction failed",
        body: "INR 600.00 debited attempt failed on A/c XX1234 on 19-12-2026.",
        receivedAt: "2026-12-19T13:00:00.000Z",
      },
    ],
    statements: [
      {
        meta: {
          messageId: "m-stmt-1",
          attachmentId: "att-csv",
          filename: "hdfc_statement.csv",
          mimeType: "text/csv",
          size: 512,
          subject: "HDFC Bank Statement",
        },
        detectedAccountId: "hdfc-1",
        csvText: [
          "Date,Narration,Debit,Credit,Ref No",
          "18/12/2026,UPI/DR/432109876543/SWIGGY,420.00,,432109876543",
          "17/12/2026,NETFLIX SUBSCRIPTION,649.00,,NFLX998877",
        ].join("\n"),
      },
      {
        meta: {
          messageId: "m-stmt-locked",
          attachmentId: "att-pdf",
          filename: "ICICI_Statement.pdf",
          mimeType: "application/pdf",
          size: 1024,
          subject: "ICICI Card Statement",
        },
        locked: true,
        detectedAccountId: "icici-card",
      },
    ],
  });

  // Statement row for NFLX998877 + email alert for Swiggy auto-post; duplicate Swiggy statement row skipped by transactionRef!
  assert.equal(firstRun.autoPosted, 2);
  assert.equal(firstRun.queuedClarify, 2); // Acme Fitness Club (needs category) + locked PDF
  assert.equal(firstRun.flaggedIrrelevant, 2); // Promo + Failed
  assert.equal(firstRun.skippedExisting >= 1, true);

  const txRefs = firstRun.ledger.transactions.map(t => t.transactionRef);
  assert.ok(txRefs.includes("432109876543"));
  assert.ok(txRefs.includes("NFLX998877"));
  assert.equal(gmailAutoLog(firstRun.ledger).length, 2);

  // Approve Acme Fitness Club clarification AND learn rule -> next run should auto-post Acme Fitness Club!
  const clarifyItem = gmailReviewQueue(firstRun.ledger).find(q => q.status === "clarify" && q.sourceKind === "email-alert");
  assert.ok(clarifyItem);
  assert.equal(clarifyItem.transactionRef, "111222333444");
  const resolved = resolveGmailQueueItem({
    ledger: firstRun.ledger,
    itemId: clarifyItem.id,
    action: "approve",
    asOf,
    input: {category: "Personal", rememberRule: true},
  });
  assert.equal(resolved.transactions.length, 3);

  const secondRun = await runGmailAutopilotOnLedger({
    ledger: resolved,
    asOf,
    messages: [
      {
        id: "m-acme-2",
        subject: "HDFC Bank debit alert",
        body: "Rs. 950.00 debited from A/c XX1234 at Acme Fitness Club on 20-12-2026 via UPI. RRN 555666777888.",
        receivedAt: "2026-12-20T10:00:00.000Z",
      },
    ],
  });
  assert.equal(secondRun.autoPosted, 1);
  assert.equal(secondRun.ledger.transactions.length, 4);
});

test("scrubs sensitive email fields and uses AI fallback cleanly for ambiguous or irrelevant mail", async () => {
  const scrubbed = scrubMailForClassifier(
    "Dear user@example.com, INR 499.00 spent on Card 4111-2222-3333-4444 at Specialty Bookstore on 20-12-2026. Avl limit Rs 85,000.00. PAN ABCDE1234F. OTP is 991122 https://bank.example/x"
  );
  assert.ok(!scrubbed.includes("user@example.com"));
  assert.ok(!scrubbed.includes("https://"));
  assert.ok(!scrubbed.includes("4111-2222-3333"));
  assert.ok(!scrubbed.includes("85,000"));
  assert.ok(!scrubbed.includes("ABCDE1234F"));
  assert.ok(!scrubbed.includes("991122"));
  assert.ok(scrubbed.includes("Specialty Bookstore"));

  const asOf = "2026-12-20";
  const ledger = blank();
  ledger.accounts = [
    {id: "hdfc-1", name: "HDFC Savings", type: "bank", institution: "hdfc", messageEnding: "1234", opening: 10000, openingDate: "2026-01-01"},
  ];
  const result = await runGmailAutopilotOnLedger({
    ledger,
    asOf,
    messages: [
      {
        id: "m-ambig-ai",
        subject: "HDFC transaction update",
        body: "Rs. 640.00 debited from A/c XX1234 at Specialty Bookstore on 20-12-2026 via UPI Ref 778899001122.",
        receivedAt: "2026-12-20T09:00:00.000Z",
      },
      {
        id: "m-noise-ai",
        subject: "Unlock exclusive milestone lounge vouchers",
        body: "Spend Rs. 10,000 by Friday to earn bonus reward points on your card.",
        receivedAt: "2026-12-20T09:05:00.000Z",
      },
    ],
    classifyWithAi: async ({rawText}) => rawText.includes("Specialty Bookstore")
      ? {verdict: "transaction", type: "expense", merchant: "Specialty Bookstore", category: "Personal", accountId: "hdfc-1", referenceId: "778899001122", reason: "Retail store purchase"}
      : {verdict: "irrelevant", type: "", merchant: "", category: "", accountId: "", referenceId: "", reason: "Promotional reward milestone teaser"},
  });

  assert.equal(result.autoPosted, 1);
  assert.equal(result.flaggedIrrelevant, 1);
  assert.equal(result.ledger.transactions[0].category, "Personal");
  assert.equal(result.ledger.transactions[0].transactionRef, "778899001122");
  assert.equal(gmailReviewQueue(result.ledger).find(i => i.gmailMessageId === "m-noise-ai")?.status, "flagged");
});

test("Gmail autopilot automatically links sole or plate-matched vehicle expenses to vehicleLinks", async () => {
  let ledger = blank();
  ledger.accounts = [{id: "hdfc-1", name: "HDFC Savings", type: "bank", institution: "hdfc", messageEnding: "1234", opening: 10000, openingDate: "2026-01-01"}];
  ledger = putFinancialRecord(ledger, "vehicles", {
    id: "v-1", name: "Nexon EV", kind: "EV", fuelType: "EV", registrationNumber: "MH14EV0099", odometer: 5000,
  });

  const run = await runGmailAutopilotOnLedger({
    ledger,
    asOf: "2026-12-20",
    messages: [
      {
        id: "m-ev-charge",
        subject: "Tata Power EZ Charge payment",
        body: "Rs. 380.00 debited from A/c XX1234 at Tata Power EZ Charge on 20-12-2026 via UPI Ref 990011223344.",
        receivedAt: "2026-12-20T08:00:00.000Z",
      },
      {
        id: "m-fastag",
        subject: "NHAI FASTag toll debit",
        body: "INR 115.00 debited from A/c XX1234 at NHAI FASTag MH14EV0099 on 20-12-2026 via UPI Ref 880011223344.",
        receivedAt: "2026-12-20T08:30:00.000Z",
      },
    ],
  });

  assert.equal(run.autoPosted, 2);
  const links = workspaceRows(run.ledger, "vehicleLinks");
  assert.equal(links.length, 2);
  assert.ok(links.some(l => l.vehicleId === "v-1" && l.classification === "Fuel or charging"));
  assert.ok(links.some(l => l.vehicleId === "v-1" && l.classification === "FASTag, tolls & parking"));
});
