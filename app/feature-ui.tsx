"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { balance, amountFromInput, dayShift, field, hasReversal, money, monthLabel, monthShift, rows, today, validDate, type Ledger, type Row } from "../lib/ledger";
import {
  linkExistingBill, obligations, paymentModes, recordBill, recordEmi, recordPendingCard, saveTransaction,
  type Obligation, type Save
} from "../lib/finance";
import { Icon } from "./icons";

export const dateText = (date: string) => new Intl.DateTimeFormat("en-IN", {day: "numeric", month: "short", year: "numeric", timeZone: "UTC"})
  .format(new Date(date + "T12:00:00Z"));
export const accountName = (s: Ledger, id: unknown) => s.accounts.find(a => a.id === id)?.name ?? "Choose payment account";
export type FeatureProps = {ledger: Ledger; month: string; asOf: string; save: Save; busy: boolean; error?: string};
export const value = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
export const amount = (data: FormData, key: string, maximum = 10_000_000_000) => amountFromInput(value(data, key), maximum);

export function Panel({title, subtitle, action, children}: {title: string; subtitle?: string; action?: ReactNode; children: ReactNode}) {
  return <section className="panel"><div className="panel-head"><div><h2>{title}</h2>{subtitle && <p className="muted">{subtitle}</p>}</div>{action}</div>{children}</section>;
}
const statTones = ["sky", "emerald", "violet", "amber", "indigo"] as const;
export function Stats({items}: {items: [string, number | string, string?][]}) {
  return <div className="feature-stats">{items.map(([label, total, note], i) =>
    <article key={label} className={"feature-stat metric-" + (i % 3)} data-tone={statTones[i % statTones.length]}>
      <span>{label}</span>
      <strong>{typeof total === "number" ? money(total) : total}</strong>
      {note && <small>{note}</small>}
    </article>)}</div>;
}
function isDateInRange(iso: string, min?: string, max?: string): boolean {
  if (!validDate(iso)) return false;
  if (min && validDate(min) && iso < min) return false;
  if (max && validDate(max) && iso > max) return false;
  return true;
}

function monthDaysGrid(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return [];
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({length: count}, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export function DateField({
  name, label, initial = "", required = true, min, max, onValueChange, className = "",
}: {
  name: string; label: string; initial?: string; required?: boolean; min?: string; max?: string;
  onValueChange?: (value: string) => void; className?: string;
}) {
  const id = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const todayIso = today();
  const yesterdayIso = dayShift(todayIso, -1);
  const normalizedInitial = String(initial ?? "");
  const [val, setVal] = useState(normalizedInitial);
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => (validDate(normalizedInitial) ? normalizedInitial : todayIso).slice(0, 7));
  const [manual, setManual] = useState(normalizedInitial);

  useEffect(() => {
    setVal(normalizedInitial);
    setManual(normalizedInitial);
    if (validDate(normalizedInitial)) setViewMonth(normalizedInitial.slice(0, 7));
  }, [normalizedInitial]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (hostRef.current && !hostRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function commit(next: string, closePopover = true) {
    setVal(next);
    setManual(next);
    if (validDate(next)) setViewMonth(next.slice(0, 7));
    onValueChange?.(next);
    if (closePopover) setOpen(false);
  }

  const hasValid = validDate(val);
  const display = hasValid ? dateText(val) : "Pick date";
  const weekday = hasValid
    ? new Intl.DateTimeFormat("en-IN", {weekday: "short", timeZone: "UTC"}).format(new Date(val + "T12:00:00Z"))
    : "";
  const cells = monthDaysGrid(viewMonth);
  const leadPads = cells[0] ? new Date(cells[0] + "T12:00:00Z").getUTCDay() : 0;

  return (
    <div ref={hostRef} className={"atlas-date-field" + (className ? " " + className : "")} data-open={open}>
      <label
        className="atlas-date-label"
        onClick={() => {
          triggerRef.current?.focus();
          if (!open && validDate(val)) setViewMonth(val.slice(0, 7));
          setOpen(v => !v);
        }}
      >
        {label}
      </label>
      <input
        id={id}
        className="sr-only atlas-date-input"
        type="text"
        tabIndex={-1}
        aria-hidden="true"
        name={name}
        value={val}
        required={required}
        onChange={event => commit(event.target.value, false)}
      />
      <button
        ref={triggerRef}
        type="button"
        className="atlas-date-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}: ${display}`}
        onClick={() => {
          if (!open && validDate(val)) setViewMonth(val.slice(0, 7));
          setOpen(v => !v);
        }}
      >
        <Icon name="calendar" className="atlas-date-icon" />
        <span className="atlas-date-value" data-empty={!hasValid}>{display}</span>
        {weekday && <span className="atlas-date-weekday">{weekday}</span>}
        <Icon name="down" className="atlas-date-caret" />
      </button>
      {open && (
        <div className="atlas-date-popover" role="dialog" aria-label={label + " calendar"}>
          <div className="atlas-date-quick">
            <button type="button" disabled={!isDateInRange(todayIso, min, max)} onClick={() => commit(todayIso)}>Today</button>
            <button type="button" disabled={!isDateInRange(yesterdayIso, min, max)} onClick={() => commit(yesterdayIso)}>Yesterday</button>
            {!required && <button type="button" onClick={() => commit("")}>Clear</button>}
          </div>
          <div className="atlas-date-nav">
            <button type="button" aria-label="Previous month" onClick={() => setViewMonth(m => monthShift(m, -1))}><Icon name="left" /></button>
            <strong>{monthLabel(viewMonth)}</strong>
            <button type="button" aria-label="Next month" onClick={() => setViewMonth(m => monthShift(m, 1))}><Icon name="right" /></button>
          </div>
          <div className="atlas-date-weekdays" aria-hidden="true">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d => <span key={d}>{d}</span>)}
          </div>
          <div className="atlas-date-grid">
            {Array.from({length: leadPads}, (_, i) => <span key={"pad-" + i} className="atlas-date-pad" />)}
            {cells.map(iso => {
              const disabled = (min && validDate(min) && iso < min) || (max && validDate(max) && iso > max);
              return (
                <button
                  key={iso}
                  type="button"
                  className="atlas-date-cell"
                  disabled={Boolean(disabled)}
                  data-selected={iso === val}
                  data-today={iso === todayIso}
                  aria-pressed={iso === val}
                  onClick={() => commit(iso)}
                >
                  {Number(iso.slice(8))}
                </button>
              );
            })}
          </div>
          <div className="atlas-date-jump">
            <input
              type="text"
              inputMode="numeric"
              maxLength={10}
              aria-label="Enter date as YYYY-MM-DD"
              placeholder="YYYY-MM-DD"
              value={manual}
              onChange={event => {
                const next = event.target.value.trim();
                setManual(next);
                if (isDateInRange(next, min, max)) commit(next, false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function Input({name, label, initial = "", type = "text", required = true, ...props}: {
  name: string; label: string; initial?: string | number; type?: string; required?: boolean; min?: string | number; max?: string | number; step?: string | number; maxLength?: number; readOnly?: boolean
}) {
  if (type === "date") {
    return <DateField name={name} label={label} initial={String(initial ?? "")} required={required}
      min={typeof props.min === "string" ? props.min : undefined}
      max={typeof props.max === "string" ? props.max : undefined} />;
  }
  const id = useId();
  return <label htmlFor={id}>{label}<input id={id} name={name} type={type} defaultValue={initial} required={required} {...props} /></label>;
}
export function Select({name, label, initial = "", options, required = true, placeholder}: {
  name: string; label: string; initial?: string | number; options: {id: string; name: string}[]; required?: boolean; placeholder?: string
}) {
  const id = useId();
  return <label htmlFor={id}>{label}<select id={id} name={name} defaultValue={initial} required={required}>
    <option value="">{placeholder ?? (required ? "Choose…" : "None")}</option>{options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select></label>;
}
export function Check({name, label, initial = false}: {name: string; label: string; initial?: boolean}) {
  const id = useId();
  return <label className="checkbox" htmlFor={id}><input id={id} name={name} type="checkbox" defaultChecked={initial} />{label}</label>;
}
export function Table({headers, children}: {headers: string[]; children: ReactNode}) {
  return <div className="table-scroll"><table><thead><tr>{headers.map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
export function Editor({title, close, busy, error, onSave, children, submit = "Save", className = "", initialFocus}: {
  title: string; close: () => void; busy: boolean; error?: string; onSave?: (data: FormData) => Promise<boolean>; children: ReactNode; submit?: string;
  className?: string; initialFocus?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [localError, setLocalError] = useState("");
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    if (initialFocus) element?.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      element?.close();
      requestAnimationFrame(() => {
        if (element?.isConnected || document.querySelector("dialog[open]")) return;
        if (trigger instanceof HTMLElement && trigger.getClientRects().length && !trigger.matches(":disabled")) trigger.focus();
        else document.getElementById("workspace-heading")?.focus();
      });
    };
  }, [initialFocus]);
  return <dialog ref={dialog} className={"feature-dialog " + className} aria-labelledby={titleId} onCancel={event => {event.preventDefault();if (!busy) close();}}>
    <div className="dialog-heading"><h2 id={titleId}>{title}</h2><button type="button" disabled={busy} aria-label="Close editor" onClick={close}><Icon name="close" /></button></div>
    {onSave ? <form onSubmit={async event => {
      event.preventDefault();
      setLocalError("");
      try { if (await onSave(new FormData(event.currentTarget))) close(); }
      catch (problem) {setLocalError(problem instanceof Error ? problem.message : "Could not save this record.");}
    }}><fieldset disabled={busy}><div className="editor-fields">{children}</div>
      {(localError || error) && <p className="error" role="alert">{localError || error}</p>}
      <div className="dialog-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" type="submit"><Icon name="check" /><span>{busy ? "Saving…" : submit}</span></button></div>
    </fieldset></form> : <div className="dialog-body">{children}</div>}
  </dialog>;
}

export function PaymentEditor({item, ledger, asOf, save, close, busy, error}: {
  item: Obligation; ledger: Ledger; asOf: string; save: Save; close: () => void; busy: boolean; error?: string
}) {
  const pending = item.pending;
  const canPending = Boolean(item.statement || (item.bill && !item.bill.legacy));
  const cash = ledger.accounts.filter(a => a.type !== "credit");
  const source = field(pending ?? {}, "accountId") || item.accountId || field(ledger.settings.salary as Row ?? {}, "accountId") || cash[0]?.id;
  const accounts = item.bill ? ledger.accounts : cash;
  const [fundingId, setFundingId] = useState(source);
  const [paymentAmount, setPaymentAmount] = useState((item.pending ? Number(item.pending.amount) : item.amount / 100).toFixed(2));
  const funding = cash.find(account => account.id === fundingId);
  const recorded = funding ? balance(ledger, funding, asOf) : 0;
  const remaining = recorded - Math.round(Number(paymentAmount) * 100);
  const matching = item.statement ? ledger.transactions.filter(t => t.type === "cardPayment" && t.toId === item.statement?.cardId &&
    !hasReversal(ledger, t.id, asOf) && !((ledger.settings.cardStatementPayments as Row[] | undefined) ?? []).some(p => p.transactionId === t.id)) :
    item.bill ? ledger.transactions.filter(t => t.type === "expense" && t.date <= asOf && !t.serviceId && !t.billId && !t.loanId &&
      !hasReversal(ledger, t.id, asOf) && !rows(ledger.settings.servicePayments).some(p => p.transactionId === t.id) &&
      Math.abs(Date.parse(t.date) - Date.parse(item.date)) <= 32 * 86400000) : [];
  return <Editor title={item.impact === "card" ? "Record card charge" : "Record payment"} busy={busy} error={error} close={close} submit="Save payment"
    onSave={async data => save(s => {
      const payment = {date: value(data, "date"), amount: amount(data, "amount"), accountId: value(data, "accountId") || source,
        initiatedDate: value(data, "initiatedDate"), mode: value(data, "mode"), reference: value(data, "reference"), pending: value(data, "status") === "pending"};
      if (item.bill) {
        if (value(data, "existing")) {
          const t = s.transactions.find(t => t.id === value(data, "existing"));
          if (payment.pending || !t || t.accountId !== payment.accountId || t.date !== payment.date || t.amount !== payment.amount)
            throw new Error("The existing debit must match the source, settlement date and amount.");
          return linkExistingBill(s, t.id, item.bill.key, asOf);
        }
        return recordBill(s, item.bill, payment, asOf, field(pending ?? {}, "id"));
      }
      if (item.installment) return recordEmi(s, item.installment.loan.id, item.installment.number, payment.date, payment.accountId, asOf);
      if (item.statement) return recordPendingCard(s, field(item.statement, "id"), payment, asOf, field(pending ?? {}, "id"), value(data, "existing"));
      if (item.cardId && item.impact === "out") return saveTransaction(s, {id: crypto.randomUUID(), type: "cardPayment", date: payment.date,
        amount: payment.amount, accountId: payment.accountId, toId: item.cardId, category: "", note: "Credit card repayment"}, asOf);
      throw new Error("Open this scheduled transaction from Transactions to change its date or confirm it.");
    })}>
    <p className="editor-note">{item.name} · due {dateText(item.date)} · {money(item.amount)}
      {item.impact === "card" && <small>A card charge increases the card balance. The card repayment is recorded separately.</small>}</p>
    {canPending && <Select name="status" label="Payment status" initial="cleared" options={[{id: "cleared", name: "Cleared — money has moved"}, {id: "pending", name: "Pending — awaiting settlement"}]} />}
    <label>Amount ₹<input name="amount" inputMode="decimal" required value={paymentAmount}
      onChange={event => setPaymentAmount(event.target.value)} readOnly={Boolean(item.installment)} /></label>
    <Input name="initiatedDate" label="Initiated on" type="date" initial={field(pending ?? {}, "initiatedDate") || asOf} max={asOf} />
    <Input name="date" label="Cleared / posted on" type="date" initial={asOf} max={asOf} />
    {item.impact !== "card" || item.bill ? <label>Payment account<select name="accountId" required value={fundingId} onChange={event => setFundingId(event.target.value)}>
      <option value="">Choose…</option>
      {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
    </select></label> :
      <p className="editor-note">Posted to {accountName(ledger, item.accountId)}</p>}
    {funding && item.impact !== "card" && /^\d{1,10}(\.\d{1,2})?$/.test(paymentAmount.trim()) &&
      <p className="editor-note" aria-live="polite">Recorded today · {money(recorded)}
        <small>After a new payment · {money(remaining)}{remaining < 0 ? " · Insufficient recorded cash" : ""}</small>
      </p>}
    <Select name="mode" label="Payment mode" initial={field(pending ?? {}, "mode") || "Other"} options={paymentModes.map(mode => ({id: mode, name: mode}))} />
    <Input name="reference" label="Reference / UTR" initial={field(pending ?? {}, "reference")} required={false} maxLength={100} />
    {matching.length > 0 && <Select name="existing" label={item.bill ? "Link an existing expense" : "Link an existing repayment"} required={false}
      options={matching.map(t => ({id: t.id, name: t.date + " · " + money(Math.round(t.amount * 100)) + " · " + accountName(ledger, t.accountId)}))} />}
  </Editor>;
}

export function UpcomingChooser({ledger, asOf, monthEnd, save, busy, error}: {
  ledger: Ledger; asOf: string; monthEnd: string; save: Save; busy: boolean; error?: string
}) {
  const id = useId();
  const [selected, setSelected] = useState<Obligation | null>(null);
  const items = obligations(ledger, "1900-01-01", monthEnd, asOf).filter(item => item.bill || item.installment || item.statement);
  return <><label className="upcoming-chooser" htmlFor={id}>Choose a bill, EMI or card payment through {dateText(monthEnd)}<select id={id} name="upcomingObligation" value="" onChange={event => setSelected(items.find(item => item.id === event.target.value) ?? null)}>
    <option value="">Ordinary transaction / choose an upcoming payment…</option>
    {items.map(item => <option key={item.id} value={item.id}>{item.date} · {item.name} · {money(item.amount)}</option>)}
  </select></label>
  {selected && <PaymentEditor item={selected} ledger={ledger} asOf={asOf} save={save} busy={busy} error={error} close={() => setSelected(null)} />}</>;
}
