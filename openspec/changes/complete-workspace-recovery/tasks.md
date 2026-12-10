# Tasks

## 1. Coverage and backup

- [x] 1.1 Add a non-mutating, vault-scoped device-library availability check that distinguishes empty, nonempty and failure; verify isolation, no mutations and error handling with synthetic IndexedDB tests. [G02 / UX02; R1]
- [x] 1.2 Implement guided backup coverage and per-part prepared/acknowledged/empty/error states, preserving individual exports; verify normal, empty, size-limit, cancelled-download and query-failure scenarios. [G02 / UX02; R1]

## 2. Guided recovery

- [x] 2.1 Integrate existing ledger preview, explicit confirmation and recovery snapshot into the guided journey; warn about existing or indeterminate destination-library contents before replacement; verify old `.atlasenc`, wrong passphrase, corruption, cancellation and unchanged pre-existing library records. [G02 / UX02; R2]
- [x] 2.2 Integrate device-library restore with per-part status, rebind to the committed ledger revision and reset on lock/vault switch; verify old `.atlasdevice`, occupied target, stale revision and partial success without overwrites. [G02 / UX02; R2]
- [x] 2.3 Show cross-snapshot timing/origin uncertainty and avoid invented atomicity; verify missing trustworthy metadata, abort before commit, lost result after possible commit, unknown outcome and no automatic retry. [G02 / UX02; R2]
- [x] 2.4 Update existing backup/recovery documentation to explain coverage, separate passphrases, current-device scope, limits, partial outcomes and safe recovery; check instructions against the implemented flow. [G02 / UX02; R1-R2]

## 3. Accessibility and integration

- [x] 3.1 Verify and correct keyboard operation, focus restoration, accessible status/errors, reduced motion and light/dark contrast for the guided flow at 320, 390, 768 and 1440 CSS pixels; capture synthetic before/after evidence. [UX02; R3]
- [x] 3.2 Record implementation-time build, test, type-check and browser baselines separately from regressions; execute a synthetic end-to-end ledger, receipt, document and assistant-history backup/restore, comparing financial domain data while allowing expected revision/audit metadata changes; run relevant suites and record results. [G02 / UX02; R1-R3]
- [x] 3.3 Review the diff for data leakage, unchanged archive/API contracts and financial values; document any unverified platform or staging behavior. [G02 / UX02; R1-R3]

## Traceability

| Gap | Delta requirement | Tasks | Verification |
| --- | --- | --- | --- |
| G02 / UX02 | R1: Guided workspace backup coverage | 1.1, 1.2, 2.4, 3.2, 3.3 | Empty/nonempty/error, download acknowledgement and fictional full-workspace fixtures |
| G02 / UX02 | R2: Guided partial workspace recovery | 2.1-2.4, 3.2, 3.3 | Old formats, invalid files, passphrases, concurrent writes, interruption and partial success |
| UX02 | R3: Accessible recovery interactions | 3.1-3.3 | Keyboard, status announcements, focus, themes, reduced motion and four viewports |
