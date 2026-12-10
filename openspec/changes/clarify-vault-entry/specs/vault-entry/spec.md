## ADDED Requirements

### Requirement: Explain and protect vault entry

The entry screen SHALL distinguish the vault passphrase from Google sign-in and SHALL keep passwords masked by default and after each submission.

#### Scenario: New workspace
- **GIVEN** no local vault exists
- **WHEN** the entry screen is shown
- **THEN** it explains that a passphrase encrypts the local vault and Google connects cloud features separately.

#### Scenario: Failed unlock after revealing
- **GIVEN** the passphrase is visible
- **WHEN** the user submits an invalid passphrase
- **THEN** the input is masked again and an accessible error appears without exposing the passphrase.

#### Scenario: Existing vault
- **GIVEN** a compatible existing vault
- **WHEN** its correct passphrase is submitted
- **THEN** the existing workspace unlocks without changing its stored format.

### Requirement: Accessible responsive entry

The entry screen SHALL support keyboard access, readable labels, reduced motion and responsive layout.

#### Scenario: Narrow viewport
- **WHEN** a user opens entry at 320 CSS pixels wide
- **THEN** all controls remain reachable without horizontal scrolling and errors are announced.

#### Scenario: Reduced motion
- **WHEN** reduced motion is requested
- **THEN** entry content remains visible without relying on animation.
