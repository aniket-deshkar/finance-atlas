# Proposal

## Why

The recorded lender principal is applied to dates before its recorded effective date. This produces a false historical known debt and net position. The brownfield audit reproduced the defect with synthetic data in `lib/finance.ts` and found that the editor stores the date in `app/records.tsx`.

## What Changes

- Respect valid effective dates when calculating known bank-loan principal. Earlier dates are unknown, not zero.
- Preserve legacy undated amounts without treating them as a known balance for any date; prompt for a refreshed lender balance. Show snapshot date and unavailable status in the debt view.
- Add independent date-boundary, net-position, regression and non-mutation tests. Preserve archive formats and existing financial records.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ledger`: effective-date semantics for bank-loan balance snapshots and known debt.

## Impact

Shared financial calculation and debt view; dashboard, reports and assistant consume the shared result. No API, authorization, encryption or data migration change. Roll back by reverting code; persisted data is unchanged. Current balance snapshots may still become stale following payments; freshness policy and historical snapshot storage are outside this change.
