# Proposal

## Why

G07 identifies limited independent coverage of accounting invariants and boundary amounts. Existing tests cover individual examples, but do not establish behavior across varied fractional amounts and entry orderings. No new arithmetic defect is asserted.

## What Changes

- Specify and test transfer neutrality, card repayment non-duplication, and exact paise conservation across synthetic boundary cases.
- Preserve calculations and stored data unless tests reveal a reproducible defect; handle any discovered behavioral fix in a reviewed scope update.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ledger`: specify cross-account and card-repayment invariants for recorded entries.

## Impact

Local ledger tests and specification only. No API, storage migration, deployment, cloud access or UI changes are planned. Rollback removes tests and the change without modifying data. Staging acceptance of `harden-web-and-adk` remains independently blocked on an isolated target.
