import type { CSSProperties } from "react";
import { balance, field, latestStatement, money, statementAmounts, type Account, type Ledger } from "../lib/ledger";
import { cardCycle, cardUsage, sum } from "../lib/finance";
import { institutionFor, institutionOptions, networkFor, networkOptions } from "../lib/brands";
import { reconciliationAge } from "../lib/intelligence";
import { StatusBadge } from "./components-21st";
import { Icon } from "./icons";

export { institutionOptions, networkOptions };

export function InstitutionMark({ account, size = "md" }: { account?: Partial<Account> | null; size?: "md" | "sm" }) {
  const bank = institutionFor(account);
  const kind = account?.type ?? "bank";
  return (
    <span className="atlas-institution-mark" data-kind={bank ? "brand" : kind} data-size={size} data-bank={bank?.id}>
      {bank ? (
        <img src={"/brands/" + bank.id + ".svg"} width={size === "sm" ? 54 : 84} height={size === "sm" ? 16 : 24} alt={bank.name} />
      ) : (
        <Icon name={kind === "credit" ? "card" : kind === "cash" ? "wallet" : "bank"} />
      )}
    </span>
  );
}

export function CardNetworkBadge({ account }: { account?: Partial<Account> | null }) {
  const net = networkFor(account);
  if (!net) return null;
  return (
    <span className="atlas-card-network" data-network={net.id}>
      {net.id === "mastercard" && <span aria-hidden="true" />}
      <span>{net.name}</span>
    </span>
  );
}

export function BankCardPreview({ account, balanceText, subtitle }: {
  account: Partial<Account>;
  balanceText: string;
  subtitle?: string;
}) {
  const bank = institutionFor(account);
  const isCredit = account.type === "credit";
  const isCash = account.type === "cash";
  const ending = field(account, "messageEnding");
  const cardStyle = isCredit
    ? ({
        "--card-surface": bank?.creditBg ?? "linear-gradient(135deg, #13252d 0%, #0b161b 100%)",
        "--card-accent": bank?.creditAccent ?? "#8ee8c5",
        "--card-ink": bank?.creditInk ?? "#f2f7f8",
      } as CSSProperties)
    : ({
        "--card-accent": bank?.debitAccent ?? (isCash ? "#059669" : "var(--green)"),
        "--card-tint": bank?.debitTint ?? (isCash ? "#059669" : "var(--green)"),
      } as CSSProperties);

  return (
    <div
      className="atlas-bank-card-visual"
      data-kind={account.type ?? "bank"}
      data-bank={bank?.id ?? "generic"}
      style={cardStyle}
    >
      <div className="atlas-bank-card-head">
        <InstitutionMark account={account} size="sm" />
        <span className="atlas-bank-card-tag">
          {isCredit ? "Credit card" : isCash ? "Cash wallet" : "Bank / Debit"}
        </span>
      </div>
      <div className="atlas-bank-card-mid">
        <strong>{account.name || (isCredit ? "Credit card" : isCash ? "Cash wallet" : "Bank account")}</strong>
        <span className="atlas-card-digits">{ending ? `•••• ${ending}` : isCash ? "Cash on hand" : "•••• ••••"}</span>
      </div>
      <div className="atlas-bank-card-foot">
        <div>
          <small>{subtitle ?? (isCredit ? "Current balance" : "Recorded balance")}</small>
          <b>{balanceText}</b>
        </div>
        {!isCash && <CardNetworkBadge account={account} />}
      </div>
    </div>
  );
}

export function AccountCard({
  account,
  ledger,
  asOf,
  amount,
  edit,
  confirm,
  statements,
  remove,
}: {
  account: Account;
  ledger: Ledger;
  asOf: string;
  amount: number;
  edit: () => void;
  confirm: () => void;
  statements: () => void;
  remove?: () => void;
}) {
  const card = account.type === "credit";
  const cash = account.type === "cash";
  const bank = institutionFor(account);
  const cardNetwork = card ? networkFor(account) : undefined;
  const usage = card ? cardUsage(ledger, account, asOf) : undefined;
  const ending = field(account, "messageEnding");
  const age = reconciliationAge(ledger, account, asOf);
  const type = card ? "Credit card" : cash ? "Cash" : "Bank";
  const badgeTone = card ? "info" : cash ? "warning" : "success";
  const surfaceStyle = bank
    ? ({
        "--card-surface": bank.creditBg,
        "--card-accent": card ? bank.creditAccent : bank.debitAccent,
        "--card-tint": bank.debitTint,
        "--card-ink": bank.creditInk,
      } as CSSProperties)
    : cash
      ? ({ "--card-accent": "#059669", "--card-tint": "#059669" } as CSSProperties)
      : undefined;

  return (
    <article
      className="account atlas-account"
      data-kind={account.type}
      data-bank={bank?.id ?? "generic"}
      style={surfaceStyle}
    >
      <div className="atlas-account-face">
        <div className="atlas-account-top">
          <InstitutionMark account={account} size="sm" />
          <div className="atlas-account-badges">
            <StatusBadge tone={badgeTone}>{type}</StatusBadge>
            {remove && (
              <button
                type="button"
                className="atlas-account-delete-icon"
                aria-label={"Delete account " + account.name}
                title={"Delete " + account.name}
                onClick={remove}
              >
                <Icon name="trash" />
              </button>
            )}
          </div>
        </div>
        <div className="atlas-account-identity">
          <div className="atlas-account-title-row">
            <h3>{account.name}</h3>
            <span className="atlas-recon-pill" data-tone={age.tone} title={`Last confirmed ${age.lastDate}`}>
              <i aria-hidden="true" />{age.label}
            </span>
          </div>
          {(ending || bank) && (
            <small className="atlas-account-sub">
              {bank ? bank.short : type}
              {ending ? ` · •••• ${ending}` : ""}
            </small>
          )}
        </div>
        <div className="atlas-account-balance">
          <div>
            <small>{card ? (amount < 0 ? "Credit balance" : "Outstanding") : "Recorded balance"}</small>
            <strong>{money(card ? Math.abs(amount) : amount)}</strong>
          </div>
          {cardNetwork && (
            <span className="atlas-card-network" data-network={cardNetwork.id}>
              {cardNetwork.id === "mastercard" && <span aria-hidden="true" />}
              <span>{cardNetwork.name}</span>
            </span>
          )}
        </div>
      </div>

      {usage && usage.limit > 0 && (
        <div className="atlas-card-limit">
          <meter
            aria-label="Credit limit used"
            min={0}
            max={usage.limit}
            value={Math.min(usage.limit, Math.max(0, usage.used))}
          />
          <small>{money(Math.max(0, usage.available))} left · {(usage.utilization ?? 0).toFixed(0)}% used</small>
        </div>
      )}

      <div className="button-row">
        <button type="button" onClick={edit} aria-label={"Edit account " + account.name}>
          <Icon name="edit" />
          <span>Edit</span>
        </button>
        <button type="button" onClick={confirm} aria-label={"Confirm balance for " + account.name}>
          Balance
        </button>
        {card && (
          <button type="button" onClick={statements}>
            <Icon name="receipt" />
            <span>Statements</span>
          </button>
        )}
      </div>
    </article>
  );
}

export function CreditCardsOverview({
  ledger,
  asOf,
  onEdit,
  onConfirm,
  onStatements,
  onDelete,
  onInspect3D,
  onAddCard,
}: {
  ledger: Ledger;
  asOf: string;
  onEdit: (account: Account) => void;
  onConfirm: (account: Account) => void;
  onStatements: (account: Account) => void;
  onDelete: (account: Account) => void;
  onInspect3D: (account: Account) => void;
  onAddCard: () => void;
}) {
  const cards = ledger.accounts.filter(account => account.type === "credit");
  if (!cards.length) {
    return (
      <section className="panel atlas-cards-detail-panel">
        <div className="panel-head">
          <div>
            <h2>Credit cards &amp; billing details</h2>
            <p className="muted">Track limits, billing cycles, statement due dates, and utilization across cards.</p>
          </div>
          <button type="button" onClick={onAddCard}>
            <Icon name="plus" />
            <span>Add credit card</span>
          </button>
        </div>
        <p className="empty-copy">No credit cards added yet. Add a card above to view limits, cycles, and utilization.</p>
      </section>
    );
  }

  const totalOwed = sum(cards.map(c => Math.max(0, balance(ledger, c, asOf))));
  const totalLimit = sum(cards.map(c => cardUsage(ledger, c, asOf).limit));
  const totalReserved = sum(cards.map(c => cardUsage(ledger, c, asOf).reserved));
  const totalAvailable = sum(cards.map(c => cardUsage(ledger, c, asOf).available));
  const overallUtil = totalLimit > 0 ? Math.min(100, Math.round(((totalOwed + totalReserved) / totalLimit) * 100)) : null;

  return (
    <section className="panel atlas-cards-detail-panel" aria-label="Credit cards and billing details">
      <div className="panel-head">
        <div>
          <h2>Credit cards &amp; billing details</h2>
          <p className="muted">{cards.length} active {cards.length === 1 ? "card" : "cards"} · billing cycles, limits &amp; due dates</p>
        </div>
        <button type="button" onClick={onAddCard}>
          <Icon name="plus" />
          <span>Add card</span>
        </button>
      </div>

      <div className="atlas-cards-kpi-strip">
        <div><small>Total outstanding</small><strong>{money(totalOwed)}</strong></div>
        <div><small>Total credit limit</small><strong>{totalLimit > 0 ? money(totalLimit) : "—"}</strong></div>
        <div><small>Available credit</small><strong>{totalLimit > 0 ? money(Math.max(0, totalAvailable)) : "—"}</strong></div>
        <div><small>EMI reserved</small><strong>{money(totalReserved)}</strong></div>
        <div><small>Overall utilization</small><strong>{overallUtil !== null ? `${overallUtil}%` : "—"}</strong></div>
      </div>

      <div className="table-scroll">
        <table className="atlas-cards-detail-table">
          <thead>
            <tr>
              <th>Card</th>
              <th className="number">Balance</th>
              <th className="number">Limit / Available</th>
              <th>Utilization</th>
              <th>Billing cycle</th>
              <th>Latest statement</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cards.map(card => {
              const bank = institutionFor(card);
              const net = networkFor(card);
              const ending = field(card, "messageEnding");
              const bal = balance(ledger, card, asOf);
              const usage = cardUsage(ledger, card, asOf);
              const cycle = cardCycle(ledger, card, asOf);
              const st = latestStatement(ledger, card.id, asOf);
              const stDue = st ? statementAmounts(ledger, st, asOf).due : null;
              const util = usage.utilization ?? 0;
              return (
                <tr key={card.id}>
                  <td>
                    <div className="atlas-tx-account-cell">
                      <InstitutionMark account={card} size="sm" />
                      <div>
                        <strong>{card.name}</strong>
                        <small>{[bank?.short, net?.name, ending ? `•••• ${ending}` : ""].filter(Boolean).join(" · ") || "Credit card"}</small>
                      </div>
                    </div>
                  </td>
                  <td className="number">
                    <strong>{money(Math.abs(bal))}</strong>
                    {bal < 0 && <small>Credit</small>}
                  </td>
                  <td className="number">
                    <strong>{usage.limit > 0 ? money(usage.limit) : "Unset"}</strong>
                    {usage.limit > 0 && <small>{money(Math.max(0, usage.available))} left</small>}
                  </td>
                  <td>
                    {usage.limit > 0 ? (
                      <div className="atlas-table-meter">
                        <meter min={0} max={usage.limit} value={Math.min(usage.limit, Math.max(0, usage.used))} />
                        <small>{util.toFixed(1)}%{usage.reserved > 0 ? ` · ${money(usage.reserved)} EMI` : ""}</small>
                      </div>
                    ) : (
                      <small className="muted">Set limit</small>
                    )}
                  </td>
                  <td>
                    <strong>Bill day {Number(card.statementDay) || 15} · Due day {Number(card.dueDay) || 5}</strong>
                    <small>Next due {cycle.due}</small>
                  </td>
                  <td>
                    {stDue !== null ? (
                      <StatusBadge dot tone={stDue > 0 ? "warning" : "success"}>
                        {stDue > 0 ? `${money(stDue)} due` : "Settled"}
                      </StatusBadge>
                    ) : (
                      <small className="muted">No statement</small>
                    )}
                  </td>
                  <td>
                    <div className="button-row">
                      <button type="button" onClick={() => onInspect3D(card)}><Icon name="compass" /><span>3D</span></button>
                      <button type="button" onClick={() => onStatements(card)}><Icon name="receipt" /><span>Statements</span></button>
                      <button type="button" onClick={() => onConfirm(card)}><span>Balance</span></button>
                      <button type="button" onClick={() => onEdit(card)} aria-label={"Edit " + card.name}><Icon name="edit" /></button>
                      <button type="button" onClick={() => onDelete(card)} aria-label={"Remove " + card.name}><Icon name="trash" /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
