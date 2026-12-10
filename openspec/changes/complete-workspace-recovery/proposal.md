# Proposal

## Why

G02 / UX02: an encrypted ledger export contains transactions and embedded receipts but excludes the separate device library containing document originals and Assistant history. The current settings disclose this distinction, yet a user can complete only one export or restore and mistake it for a complete workspace recovery. The incomplete-recovery risk is confirmed by the separate persistence paths, not by a reproduced user data-loss incident.

## What Changes

- Add a guided, accessible two-part backup and recovery journey in Settings that identifies the contents and limitations of each archive and clearly reports partial outcomes.
- Reuse the existing `.atlasenc` ledger and `.atlasdevice` library formats and their validation, passphrase, preview, empty-destination and recovery-snapshot safeguards. Do not imply a browser download was saved or that two files represent the same point in time.
- Verify with fictional records, including ledger receipts, documents and chat; test partial failures and accessible responsive interaction.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `vault-recovery`: guided, truthful backup and restore completeness reporting on top of existing encrypted archives.

## Impact

The web and desktop Data, backup & security settings view, its local backup controls and recovery guidance change. Android app updates, Android builds and Android-specific verification are excluded for now. Shared web code may be picked up by a later Android rebuild; that is outside this change and is not a claim of Android support. No API, cloud authorization, sync behavior, financial calculations, encryption algorithm or archive migration is required. Existing independent export and restore actions remain available. `harden-web-and-adk` already implements device portability; its two staging tasks remain separate and must not be claimed complete. An isolated local implementation is possible without production access. Roll back UI changes without altering existing archives; partially completed restores remain as explicitly reported and use existing recovery mechanisms.

## Scope, alternatives and risks

Two separate archives are retained rather than introducing a combined format or automatic cloud library sync. This preserves compatibility and avoids pretending that separate snapshots are atomic. A user must select each relevant file and passphrase, confirm ledger replacement, and restore library records only into an empty target. Ledger replacement retains the destination vault salt and library; existing documents may belong to a different ledger and cannot be treated as matching the restored ledger. A prepared browser download is not proof of durable saving; the UI must distinguish preparation, user-confirmed possession and verified restore. Empty libraries, interruptions, wrong passphrases, stale vault revisions, unknown snapshot dates, capacity limits, and occupied destinations must remain visible and recoverable. A complete review of cross-device staging is still pending under the existing hardening change.
