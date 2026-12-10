# Design

## Context

Existing ledger examples in `tests/ledger.test.mjs` cover individual payments and refunds. G07 calls for independently calculated expectations across boundaries. The shared ledger calculation and import paths are unchanged.

## Goals / Non-Goals

**Goals:** Exercise recorded transfer and card repayment conservation with deterministic synthetic paise values and independently calculated expected results.

**Non-Goals:** New money representation, forecasting, UI changes, cloud work, and unreviewed financial calculation changes.

## Decisions

Use table-driven Node tests with synthetic accounts and amounts from one paise through large valid values. Compare each account balance and income/spending before and after the movement; avoid deriving expectations from production helper functions. Verify inputs remain unmodified. No dependencies or generated financial records are required.

## Risks / Trade-offs

A discovered failing case may indicate a defect or a misunderstood existing contract; preserve the failing evidence and revise the change before any behavior modification. Tests cannot prove all financial scenarios.

## Migration Plan

No data migration. Revert the tests and proposal to roll back; no existing ledger is altered.
