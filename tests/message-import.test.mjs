import {test} from "node:test";
import assert from "node:assert/strict";
import {blank} from "../lib/ledger.ts";
import {mapTransactionMessage, matchingMessageAccount, recordMessage, recordedMessageFingerprints} from "../lib/message-import.ts";
import {extractGmailAttachments, extractGmailMessageText} from "../lib/google-workspace.ts";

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
