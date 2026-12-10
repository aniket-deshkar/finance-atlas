# Design

## Context

The ledger stores one principal snapshot and an optional date per loan in settings; the shared debt calculation supplies dashboard, reports, assistance and planning. See proposal and ledger delta. No historical snapshot series exists.

## Goals / Non-Goals

**Goals:** Make effective-date handling consistent across shared consumers, explain unknown balances, preserve stored data and support legacy vaults.

**Non-Goals:** Loan amortization, freshness thresholds, snapshot history, bulk migration, new services, and changing credit-card or manual-debt arithmetic.

## Decisions

- In `debtRows`, a numeric principal is known only if its stored date passes the existing strict date validator and is at or before the requested date. Use null for an unavailable computed balance and the existing unknown count, never zero. Return the valid snapshot date as metadata for the loan row.
- Legacy missing or invalid dates are unknown: assuming today or an earlier date would fabricate financial history. Preserve the raw values in the ledger and ask the user to refresh the lender balance through the existing editor. Existing backups remain readable; totals may become explicitly incomplete until refreshed.
- Display the snapshot date alongside known balances and explain future or undated snapshots in the debt table. Retain the existing dialog and labels. Do not invent balances, add motion or introduce dependencies. Date text and status must be readable in both themes and at narrow widths.
- Reuse existing net-position unknown propagation; no public API or persisted data shape changes. Only a single latest snapshot is stored; earlier snapshots cannot be recovered.

## Risks / Trade-offs

- [Legacy balances become unknown] -> Provide actionable refresh text and preserve stored amounts; no silent migration.
- [A dated balance may become stale after payments] -> Display its date; a freshness policy is deferred.
- [Shared totals change] -> Test exact known and unknown propagation with synthetic data and unchanged unrelated debt.

## Migration Plan

No data migration. The calculation change applies on read. Reverting the code restores previous read behavior without changing persisted values, but also restores the defect.

## Review

Independent self-review: APPROVED WITH NON-BLOCKING FINDINGS. The missing-date policy intentionally exposes incomplete legacy data instead of guessing. A full responsive and assistive-technology pass is not available in the current sandbox; do not claim it passed. One snapshot cannot answer historical queries before its date; historical storage is a separate change.
