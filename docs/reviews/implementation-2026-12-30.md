# Finance Atlas experience and reliability update

This is the implementation follow-up to the [architecture and UX audit](solution-architecture-and-ux-audit-2026-12-30.md). The original captures remain unchanged. These images use fictional records in an isolated Chrome profile.

## Walkthrough

| Screen | Before | Updated | What changed |
|---|---|---|---|
| Entry | [Create](2026-12-30/create-390.png) | [Create](2026-12-30/updated/create-390.png) · [Unlock](2026-12-30/updated/unlock-1440.png) | Simpler card, explicit copy and hidden generated passphrases. Enter the generated passphrase again to confirm it. |
| First use | [Desktop](2026-12-30/empty-1440.png) | [Phone](2026-12-30/updated/empty-390.png) | Add an account or restore a backup. Statement import needs an account. |
| Dashboard | [Desktop](2026-12-30/filled-1440.png) · [Phone](2026-12-30/filled-390.png) | [Desktop](2026-12-30/updated/filled-1440.png) · [Phone](2026-12-30/updated/filled-390.png) | The balance leads, the chart identifies its scope, and the schedule separates card charges from cash due. Assistant opens from the header. |
| Settings | [Phone](2026-12-30/settings-390.png) | [Phone](2026-12-30/updated/settings-390.png) · [Desktop](2026-12-30/updated/settings-1440.png) | Four sections in the private app. Advanced layout choices remain available under Preferences. |
| Transactions | [Phone](2026-12-30/Transactions-390.png) | [Phone](2026-12-30/updated/Transactions-390.png) | Each row fits the screen and keeps Details in reach. |
| Security | [Phone](2026-12-30/security-390.png) | [Phone](2026-12-30/updated/security-390.png) | New workspaces use a 15-minute idle lock and require opt-in for refresh resume. |
| Budget and statements | [Budget](2026-12-30/Monthlybudget-1440.png) · [Statements](2026-12-30/Cardstatements-1440.png) | [Budget](2026-12-30/updated/Monthlybudget-390.png) · [Statements](2026-12-30/updated/Cardstatements-390.png) | Three headline figures, expandable EMI detail and a shorter path to recording a first statement. |

## Where tools moved

- **Transactions** contains categories and templates. **Reconciliation** contains statement automation. **Monthly report** contains printing and exports.
- **Accounts** separates metadata edits from dated balance confirmations. The second flow previews the adjustment. **Receipts** and **Cashback** search across all eligible transactions, 50 matches at a time.
- **Settings → Security & data** contains local unlock methods, ledger and device library backups, recovery history and sync on configured builds. **Assistant & privacy** contains Assistant preferences. Cloud messaging, history sharing and public search require explicit choices.

## Reliability checks

- **F1–F4.** The 14-day total covers today through day 13. A five-payment test with ₹400 available and ₹1,000 due returns 40% and a ₹600 shortfall. The four-row preview expands. Surplus has a reporting period, the trend identifies accounts and investments, and replacing an existing budget requires confirmation and a checkpoint.
- **S1–S2.** Chrome creates a key, locks, unlocks with the key, changes the passphrase, locks again and opens with the new passphrase. A separate encrypted ledger is previewed and restored. A storage test restores the device library under another vault key and checks that a populated library is protected. Both backup files and their original passphrase are needed for a full migration.
- **S3–S8.** The API distinguishes the current revision from a previously accepted upload. The client rechecks replays for older servers. Sync failures can be retried. Amount masking also hides the dashboard savings percentage. New passphrase fields start masked. Changing a passphrase invalidates local passkeys and recovery slots.
- **Storage.** Statement postings, the encrypted original and review outcomes commit in one IndexedDB transaction. Stale device records abort a write. Tests cover conflicting index writes and late chat replies. A conflict requires reopening the workspace to load current data.

## Verification boundaries

The private static build, TypeScript check, 77 application tests, 30 API tests and Chrome smoke suite passed. Chrome traversed 24 destinations, including desktop and phone layouts. Security checks included light and dark themes at 320, 390, 768 and 1440 CSS pixels. Six legacy comparison tests skipped because their external references were unavailable.

This is a local implementation. Live owner sign-in, real cloud conflicts, deployed permissions and retention, physical biometrics, native packaging, the public demo release, screen-reader testing and usability trials still need separate validation. Dashboard and Reconciliation now show a shared queue that resumes saved statements in Documents. Payment editors preview the effect of a new debit on today's recorded balance. Investments shows the age of each quote. The two import screens retain separate review interfaces. Wider accessibility testing remains open.

## Local follow-up after the production release

The deployed revision is `a5544d9`. The changes below are in the local working tree. Promotion is on hold until the remaining acceptance checks are complete.

| Audit stage | Implementation and local evidence | Open checks |
|---|---|---|
| 1. Financial accuracy and recovery | Dashboard, Insights, Assistant and Monthly report share known net worth and missing-data counts. The active salary cycle and configured reporting period have separate regression checks. Chrome restored both backup downloads in one clean profile and verified an account, receipt and statement. | Verify the same migration with packaged native builds and a physical device. |
| 2. State and sync | A workspace-level controller tracks the acknowledged revision and displays sync status on every page of configured builds. The dashboard unmounts when inactive. Chrome interrupted a statement write and confirmed one posting after retry. Hiding a tab during a save and broadcasting a lock during rotation both left the vault locked. | Exercise signed-in sync, conflict resolution, offline retry and the three AI paths with a fictional staging vault. Confirm production permissions and retention separately. |
| 3. Everyday workflows | Navigation checks unsaved settings and backup inputs. Theme changes use per-vault device storage. Masking applies immediately for the unlocked session. Documents, Monthly report and Assistant load separately. | Review the remaining page actions and test complex drafts, long lists and a 5,000-row import on a phone. |
| 4. Accessibility and distribution | Keyboard focus, reduced motion and selected security contrast checks passed in Chrome. Private and demo builds have separate smoke checks. Release metadata identifies the product flavor and cloud capability. | Complete screen-reader and contrast checks across screens, measure performance on a mid-range phone, verify signed Android packages and run the packaged Windows pairing and recovery checks. |

### Backend verification

TypeScript passed. The application suite passed 87 tests with six legacy skips. All 34 API tests and 11 Python 3.12 worker tests passed. The worker tests use fixture models.

- Budget calculations group entries by period and category. Regression tests cover rollovers, refunds, split card repayments and reversals across reporting periods. Duplicate alerts use the same matching rules as entry validation. Recurring suggestions exclude reversed payments.
- Chat and AG-UI share validation and usage accounting. A local HTTP disconnect test confirmed that the worker received the cancellation and the API settled the reservation once. Timeouts retain the estimate when the provider cost is unknown. A replay returns HTTP 409. The worker rejects responses that cite facts outside the specialist's input.
- A local Node benchmark validated 50,000 synthetic entries, reviewed and imported 5,000 CSV rows, checked history and built the analysis context. Two runs took 1.9–3.4 seconds for validation and import, 135–273 ms for history and 58–266 ms for analysis. These timings cover local calculations. The separate 50,000-entry browser test timed out.

The staging workflow requires an isolated project, Hosting site and deployment identity. The [staging checklist](../../openspec/changes/harden-web-and-adk/tasks.md) records the outstanding integration checks. The local tests use synthetic data and do not require a real financial account.
