# Spec Delta

## ADDED Requirements

### Requirement: Bank loan balance snapshot effective dates
The workspace SHALL treat a bank-loan principal snapshot as known for an as-of date only when its effective date is valid and no later than that date. It SHALL preserve the stored snapshot when it is unavailable for a requested date.

#### Scenario: Snapshot after the requested date
- **WHEN** a loan snapshot is dated after the requested as-of date
- **THEN** the loan principal is unknown for that date and is excluded from known debt totals
- **AND** the loan is counted as unknown in the net position

#### Scenario: Snapshot on or before the requested date
- **WHEN** a loan snapshot has a valid date on or before the requested as-of date
- **THEN** the recorded principal is included exactly once in known debt

#### Scenario: Missing or invalid date
- **WHEN** a stored loan snapshot has no valid effective date
- **THEN** the principal is unknown and the stored amount and date are not modified
- **AND** the user is prompted to refresh the lender balance

#### Scenario: Display of a dated balance
- **WHEN** a user views a loan snapshot with a valid effective date
- **THEN** the workspace shows that date and distinguishes a future-dated snapshot from a missing principal

#### Scenario: Unrelated debt and payments
- **WHEN** the workspace calculates credit-card or manual debt, payments, transfers, or repayments
- **THEN** their existing accounting behavior remains unchanged
