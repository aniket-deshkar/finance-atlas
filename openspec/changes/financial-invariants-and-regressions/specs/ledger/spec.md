# Spec Delta

## ADDED Requirements

### Requirement: Internal movement accounting invariants
The workspace SHALL conserve the combined cash balance and leave income and spending unchanged when a recorded transfer moves funds between two non-credit accounts without fees.

#### Scenario: Transfer at paise precision
- **WHEN** a recorded transfer of a valid positive rupee amount with at most two decimal places is applied between distinct cash or bank accounts
- **THEN** the source decreases and the destination increases by the same integer number of paise
- **AND** combined cash, period income and period spending are unchanged

### Requirement: Card repayment is not expenditure
The workspace SHALL treat an unlinked card repayment as movement between cash and the card liability, not as additional income or spending.

#### Scenario: Purchase followed by partial repayment
- **WHEN** a recorded card purchase is followed by a partial repayment from a bank account
- **THEN** the purchase contributes to spending once, the repayment does not contribute to spending or income, and both affected balances change by the repayment amount in paise
