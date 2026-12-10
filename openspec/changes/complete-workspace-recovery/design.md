# Design

## Context

The ledger envelope includes attachments and is encrypted locally; device records are separately encrypted in IndexedDB using the vault salt namespace. `app/records.tsx` already exposes separate operations. `lib/vault.ts` validates archives, enforces a 42 MB device archive / 30 MB payload / 256 record limit, and installs device records in a transaction only if the target library is empty and vault revision unchanged. The in-flight `harden-web-and-adk` change already specifies device portability and has outstanding staging acceptance.

## Goals / Non-Goals

**Goals:** Make coverage, limitations, partial progress and recovery actions clear, preserve all existing safeguards and archive compatibility, and demonstrate recovery with synthetic fixtures.

**Non-Goals:** Android app changes, builds or Android-specific verification; a new combined archive, atomic two-store restore, automatic cloud sync of the device library, merging into an occupied library, an API or authentication change, or changing financial calculations. Shared web components can affect a future Android rebuild; do not ship an Android build as part of this change.

## Decisions

1. Add a compact guided panel within the existing Data, backup & security section; retain individual actions. Each part shows contents, action, state, and contextual help. Reuse existing typography, tokens, dialogs and focus handling, with plain language and no decorative animation.
2. Backup states distinguish not started, preparing, prepared, user-acknowledged possession, empty local library and failed. A browser download event cannot prove possession; acknowledgement is a user statement, not file verification. Folder verification remains limited to the ledger. Do not claim coverage of records on other devices.
3. Recovery uses existing ledger preview/confirmation and device restore operations sequentially. Status is explicitly per operation, not an atomic commit. Do not infer matching origin or chronology from filenames, vault salt, or record count; both existing formats lack a trustworthy snapshot timestamp, so always warn that archives can differ. Partial success remains visible and neither part is automatically reversed. If a completion result is lost after a possible commit, show outcome unknown, direct the user to inspect current data, and do not retry automatically. Existing revision and empty-library guards remain authoritative.
4. Empty-library status must come from a non-mutating query scoped to the unlocked vault and distinguish query failure from empty; no record names or financial values are sent remotely. UI progress is local and ephemeral; after lock, reload, or vault switch, state resets to unknown rather than claiming earlier progress.
5. Use existing encrypted formats, passphrase handling, size limits, ledger pre-replacement recovery snapshot, local transactions, and destination namespace safeguards. Never log file contents, passphrases, document names or decrypted data. Prevent double submission and abort work on lock or vault change. Existing API and cloud-sync contracts stay unchanged.
6. Accessible labels, visible focus, error/status announcements, reduced motion, theme contrast and 320/390/768/1440 layouts are acceptance targets. Exact visual behavior needs browser and assistive-technology verification; do not declare WCAG certification based only on automated checks.
7. Before ledger replacement, check the current destination library without reading record names and warn when it is nonempty or its status is unknown. Ledger restore decrypts the source into the active vault and `saveVault` retains the destination salt and key, so pre-existing device records stay accessible but may belong to a different ledger. Never assert those records match or were restored from the backup. If the library is occupied, explain that device archive restore is blocked and offer the existing export/recovery paths, without deleting or merging records. When a ledger replacement commits, a new ledger revision is expected; re-read the active vault envelope and bind subsequent library restore to that revision. Handle session-generation changes and prevent stale completions from updating another session.
8. Compare restored financial content at the ledger domain level, including transactions, amounts, transfers, card repayments and embedded receipts, while allowing existing intentional metadata changes such as revision and restore audit entry. Device archives exclude ledger receipts; verify them with the ledger, and documents/chat with the library. Neither a library-only restore nor a failed operation changes ledger figures.

## Risks / Trade-offs

- [Different snapshot times or origins] → Explain no automatic consistency guarantee and report only independently verified outcomes.
- [Ledger restore succeeds then library fails] → Preserve the successful operation and provide actionable partial-state guidance and existing rollback/recovery tools.
- [Download cancelled by browser] → Say prepared, not saved; optional user acknowledgement is not proof.
- [Empty destination requirement blocks recovery] → Explain and preserve existing records; no automatic deletion or merge.
- [Device data exists under an earlier vault salt] → Preserve existing prior-vault export workflow; current-vault empty is not a claim that no earlier-vault records exist.
- [Commit completes just before abort or UI teardown] → Outcome is unknown until the user checks destination data; no blind retry or success notification from a stale session.

## Review corrections

- BLOCKER addressed in plan: explicitly warn and preserve existing destination-library records across ledger replacement; rebind subsequent restore to the committed revision.
- MAJOR addressed in plan: lost completion and interrupt cases require an unknown outcome, safe inspection and no automatic retries.
- MAJOR addressed in plan: archive dates and origin cannot be trusted or reconstructed from these formats; document partial outcomes and compare domain data independently of expected metadata changes.
- MINOR addressed in plan: establish an implementation-time baseline and keep Android out of scope. No independent human review or runtime checks were performed during this planning review.

## Migration Plan

No persisted format migration. Existing standalone archives and controls remain usable. Rollback removes the guidance only; existing archives and previously restored data are not rewritten. Test old archives using synthetic fixtures. Production release and isolated staging acceptance are outside this proposal.
