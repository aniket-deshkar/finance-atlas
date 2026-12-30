"use client";

import {useState} from "react";
import {useReducedMotion} from "motion/react";
import type {TransactionDraft} from "../lib/assistant-actions";
import {field, money, row, rows, validDate, type Ledger} from "../lib/ledger";
import {parseQuickAdd, parseReceiptText} from "../lib/quick-add";
import {SlidingTabs, StatusBadge} from "./components-21st";
import {Editor, Table, type FeatureProps} from "./feature-ui";
import {Icon} from "./icons";

export function QuickAddDrawer({
  ledger,
  asOf,
  busy,
  close,
  onReviewDraft,
}: FeatureProps & {
  close: () => void;
  onReviewDraft: (draft: TransactionDraft) => void;
}) {
  const reduced = Boolean(useReducedMotion()) || row(ledger.settings.appearance).reduceMotion === true;
  const [tab, setTab] = useState<"nl" | "receipt">("nl");
  const [text, setText] = useState("");
  const [receiptText, setReceiptText] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [ocrStatus, setOcrStatus] = useState("");

  const parsedNl = text.trim().length >= 3 ? parseQuickAdd(text, ledger, asOf) : null;
  const parsedReceipt = receiptText.trim() || receiptName
    ? parseReceiptText(receiptText, receiptName || "Receipt", ledger, asOf)
    : null;

  async function handleReceiptFile(file: File | undefined) {
    if (!file) return;
    setReceiptName(file.name);
    setOcrStatus("");
    try {
      if (file.type === "text/plain" || file.name.endsWith(".txt") || file.name.endsWith(".csv")) {
        const raw = await file.text();
        setReceiptText(raw.slice(0, 6000));
        setOcrStatus("Text read. Review extracted amount and merchant below.");
        return;
      }
      if (file.type.startsWith("image/") && typeof window !== "undefined") {
        const Detector = (window as unknown as {TextDetector?: new () => {detect: (img: ImageBitmap) => Promise<{rawValue: string}[]>}}).TextDetector;
        if (Detector && typeof createImageBitmap === "function") {
          const bitmap = await createImageBitmap(file);
          try {
            const detector = new Detector();
            const blocks = await detector.detect(bitmap);
            const joined = blocks.map(b => b.rawValue).join("\n").trim();
            if (joined) {
              setReceiptText(joined.slice(0, 6000));
              setOcrStatus("On-device image OCR extracted receipt lines.");
              return;
            }
          } finally {
            bitmap.close();
          }
        }
      }
      setOcrStatus("Image attached. Paste or type the receipt lines/total below to extract draft fields (OCR depends on browser TextDetector support).");
    } catch {
      setOcrStatus("Could not auto-read file text; paste receipt lines below to draft.");
    }
  }

  return (
    <Editor title="Quick capture · Under 30s" close={close} busy={busy} className="atlas-quick-dialog">
      <div className="stack">
        <SlidingTabs
          variant="neutral"
          label="Quick capture mode"
          value={tab}
          reduced={reduced}
          onChange={setTab}
          items={[
            {id: "nl", label: "Quick text", icon: "sparkle"},
            {id: "receipt", label: "Receipt photo / OCR", icon: "camera"},
          ]}
        />

        {tab === "nl" && (
          <div className="stack">
            <label>
              Type or paste shorthand
              <input
                name="quickNlInput"
                autoFocus
                value={text}
                maxLength={400}
                onChange={e => setText(e.target.value)}
                placeholder="e.g. 500 swiggy lunch hdfc · salary credited 52k · 1200 blinkit yesterday"
              />
            </label>
            <div className="atlas-quick-hints">
              {["500 swiggy lunch", "salary credited 52k", "1450 blinkit groceries", "250 uber metro today"].map(example => (
                <button key={example} type="button" onClick={() => setText(example)}>
                  <span>{example}</span>
                </button>
              ))}
            </div>
            {parsedNl && (
              <div className="atlas-quick-preview" role="status">
                <div className="atlas-quick-preview-head">
                  <StatusBadge tone={parsedNl.confidence === "high" ? "success" : "warning"} dot>
                    {parsedNl.draft.amount !== undefined ? money(Math.round(parsedNl.draft.amount * 100)) : "Amount ?"} · {parsedNl.draft.type || "expense"}
                  </StatusBadge>
                  <small>{validDate(parsedNl.draft.date) ? parsedNl.draft.date : asOf}</small>
                </div>
                <strong>{parsedNl.preview}</strong>
                {parsedNl.warnings.length > 0 && <small className="muted">{parsedNl.warnings.join(" · ")}</small>}
                <div className="button-row">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      close();
                      onReviewDraft(parsedNl.draft);
                    }}
                  >
                    <Icon name="check" />
                    <span>Review & Save draft</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "receipt" && (
          <div className="stack">
            <label className="atlas-file-label-box">
              Capture receipt photo or select file
              <input
                type="file"
                accept="image/*,.txt,.csv"
                capture="environment"
                onChange={e => void handleReceiptFile(e.target.files?.[0])}
              />
            </label>
            {ocrStatus && <p className="muted" role="status">{ocrStatus}</p>}
            <label>
              Receipt text / OCR lines (never auto-posts)
              <textarea
                rows={4}
                value={receiptText}
                maxLength={6000}
                onChange={e => setReceiptText(e.target.value)}
                placeholder="Paste bill / receipt text (merchant, date, total)…"
              />
            </label>
            {parsedReceipt && (
              <div className="atlas-quick-preview" role="status">
                <div className="atlas-quick-preview-head">
                  <StatusBadge tone={parsedReceipt.confidence === "high" ? "success" : "warning"} dot>
                    {parsedReceipt.draft.amount !== undefined ? money(Math.round(parsedReceipt.draft.amount * 100)) : "Enter amount"}
                  </StatusBadge>
                  <small>{parsedReceipt.draft.date}</small>
                </div>
                <strong>{parsedReceipt.preview}</strong>
                {parsedReceipt.warnings.length > 0 && <small className="muted">{parsedReceipt.warnings.join(" · ")}</small>}
                <div className="button-row">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      close();
                      onReviewDraft(parsedReceipt.draft);
                    }}
                  >
                    <Icon name="check" />
                    <span>Open review draft</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Editor>
  );
}

export function RecentChangesDrawer({ledger, close}: {ledger: Ledger; close: () => void}) {
  const [filter, setFilter] = useState("");
  const trail = rows(row(ledger.settings.dailyV6).auditTrail)
    .slice()
    .reverse()
    .filter(item => !filter.trim() || field(item, "changes").toLowerCase().includes(filter.toLowerCase()));

  return (
    <Editor title="Recent workspace changes" close={close} busy={false} className="atlas-wide-dialog">
      <div className="stack">
        <label>
          Filter audit feed
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter by view, import, backup…"
          />
        </label>
        {trail.length > 0 ? (
          <Table headers={["When", "Revision", "Change"]}>
            {trail.slice(0, 60).map(item => (
              <tr key={field(item, "id")}>
                <td>{field(item, "at") ? new Date(field(item, "at")).toLocaleString("en-IN") : "—"}</td>
                <td>r{String(item.from ?? 0)} → r{String(item.to ?? 0)}</td>
                <td>{field(item, "changes")}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="empty-copy">No recorded workspace edits match this filter yet.</p>
        )}
      </div>
    </Editor>
  );
}
