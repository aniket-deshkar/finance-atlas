# Spec Delta

## ADDED Requirements

### Requirement: Guided workspace backup coverage
The workspace SHALL offer a guided backup journey that identifies which records each encrypted archive covers and communicates that the two archives are separate snapshots.

#### Scenario: Nonempty device library
- **GIVEN** a workspace containing ledger transactions, receipt attachments, documents and Assistant history
- **WHEN** the user opens guided backup
- **THEN** the workspace identifies the ledger and embedded receipts as one archive and documents and Assistant history as a separate archive
- **AND** it explains that cloud ledger sync does not include the device library

#### Scenario: Empty device library
- **WHEN** the current vault has no device-library records
- **THEN** the workspace identifies the library as empty for this device and does not describe a nonexistent library archive as exported

#### Scenario: Browser download prepared
- **WHEN** an archive is prepared for a browser download
- **THEN** the workspace distinguishes preparation from proof that a file was saved and allows the user to acknowledge possession explicitly

#### Scenario: Export cannot be prepared
- **WHEN** a device export exceeds supported limits or fails
- **THEN** the workspace identifies the affected part as incomplete, retains the ledger and library, and offers a retry or existing individual export path

### Requirement: Guided partial workspace recovery
The workspace SHALL guide ledger and device-library recovery as separate operations and SHALL report the status of each part without claiming an atomic or complete restore prematurely.

#### Scenario: Restore both archives
- **GIVEN** compatible fictional ledger and device archives and their original passphrases
- **WHEN** the user previews and confirms ledger replacement and restores the library into an empty destination
- **THEN** the ledger and receipt contents are restored and the document and Assistant records are restored to the destination vault
- **AND** the workspace identifies each completed operation separately

#### Scenario: Ledger replacement with an existing device library
- **GIVEN** the destination vault contains device-library records
- **WHEN** the user previews a ledger replacement
- **THEN** the workspace warns that existing library records remain and may belong to a different ledger
- **AND** it does not claim those records came from the selected ledger backup

#### Scenario: Device restore follows ledger replacement
- **WHEN** a ledger replacement has committed and the user starts a device-library restore
- **THEN** the workspace binds the library operation to the current committed vault revision
- **AND** preserves the existing empty-library and concurrent-change checks

#### Scenario: Wrong passphrase or damaged file
- **WHEN** either archive fails validation or authentication
- **THEN** that operation does not modify its target and the user sees an actionable error
- **AND** any previously completed separate operation is reported accurately

#### Scenario: Existing destination library or concurrent change
- **WHEN** the destination library is nonempty or the vault revision changes during device restoration
- **THEN** the device restore is rejected without overwriting existing records
- **AND** the workspace explains how to proceed using the existing recovery paths

#### Scenario: Interrupted or mismatched snapshots
- **WHEN** only one part is restored, the flow is interrupted, or no trustworthy archive dates are available
- **THEN** the workspace shows the known completed and remaining parts and warns that the archives may represent different points in time or origins
- **AND** it does not claim full consistency or automatically roll back a completed separate operation

#### Scenario: Completion result lost
- **WHEN** an operation is interrupted after it may have committed but before completion can be confirmed
- **THEN** the workspace reports the outcome as unknown, asks the user to inspect the destination, and does not retry automatically

#### Scenario: Failed library availability check
- **WHEN** the application cannot determine whether the destination library is empty
- **THEN** it reports that status as unknown and does not claim that no device records exist

#### Scenario: No library restore or failed device restore
- **WHEN** the user restores only the library or the device restore fails
- **THEN** the ledger transactions, monetary amounts and receipts remain unchanged

#### Scenario: Older supported archives
- **WHEN** the user selects an existing supported `.atlasenc` or `.atlasdevice` file
- **THEN** the workspace preserves the existing passphrase, preview and validation requirements without requiring an archive migration

### Requirement: Accessible recovery interactions
The workspace SHALL make guided backup and recovery operable with keyboard and assistive technology and usable at desktop and narrow mobile widths in light and dark themes.

#### Scenario: Keyboard and screen reader use
- **WHEN** a user navigates the guided journey without a pointer
- **THEN** controls have accessible names, focus remains visible, dialog focus is managed, and progress and errors are communicated as text

#### Scenario: Narrow viewport and reduced motion
- **WHEN** the workspace is displayed at 320 CSS pixels wide or reduced motion is requested
- **THEN** required actions and status remain reachable without content being obscured and the journey does not depend on animation
