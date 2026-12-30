# Finance Atlas | Solution architecture and experience audit

**30 December 2026 · v0.2.1 · working tree based on `34fd7ab`**  
**Scope** Private web workspace, fictional demo, Fastify API, Python agent, storage, release configuration, Windows and Android integration. This is a review and redesign proposal. Application behavior is unchanged.

## Decision summary

Keep the local-first architecture. Make the first screen answer three questions in order. **What can I spend? What is due next? What needs my attention?** The most urgent work is to make those answers dependable. During this review, Chrome showed **100% covered with only ₹400 available for ₹1,000 of payments**. A new visual treatment would make that incorrect reassurance more persuasive.

The interface feels busy because navigation, summaries, Assistant prompts and actions all compete with the record being reviewed. On mobile the first transaction starts about 680 px down the screen and a floating button covers part of its amount. Simplify the screen structure before adding motion.

| Priority | Decision | Evidence and expected outcome |
|---|---|---|
| P0 | Correct payment coverage | Five payments should show ₹1,000 due, 40% coverage and a ₹600 shortfall. |
| P0 | Complete the forgotten-passphrase and restore journeys | A recovered user must be able to secure the vault again. A fresh device must have a tested way to restore the data it claims to protect. |
| P1 | Give sync one authoritative status and separate it from AI | A signed-in user must see whether this revision actually reached the cloud. |
| P1 | Remove mobile collisions and restore legible card balances | A user can read the full amount, open the record and reach Security without discovering a hidden tab strip. |
| P1 | Reduce seven Settings groups to four and fix lost edits | Move financial tasks to their working screens. Keep every existing preference readable during migration. |
| P2 | Consolidate components, animation rules and operational checks | Ship one responsive shell, then migrate the busiest workflows using measured outcomes. |

P0 means I would resolve this before relying on the product for real financial decisions or recovery. P1 belongs in the next release. P2 is planned improvement. **Observed** means reproduced locally in Chrome. **Code** identifies a source-level behavior or risk. **Verify** identifies an unanswered operational question. These labels distinguish test evidence from design judgments.

[Financial findings](#1-financial-correctness) · [Security and recovery](#2-security-recovery-and-privacy) · [Settings redesign](#3-settings-redesign) · [Screen review](#4-screen-by-screen-review) · [Visual design and motion](#5-visual-design-and-motion) · [Architecture](#6-architecture-and-operations) · [Delivery and verification](#7-delivery-and-verification)

## 1. Financial correctness

### F1 · P0 · The dashboard omits the fifth payment from coverage

**Observed.** Use a bank account with ₹400 and no other balances. On 30 December schedule five bank expenses for 31 December in this order, ₹100, ₹100, ₹100, ₹100 and ₹600. Open Dashboard, then Payment calendar for December.

| Surface | Actual result | Correct result for the fixture |
|---|---|---|
| [Dashboard](2026-12-30/five-1440.png) | Schedule count 4, ₹400 due, 100% covered | 5 due, ₹1,000 total, 40% covered, ₹600 short |
| [Payment calendar](2026-12-30/fivecalendar-1440.png) | ₹1,000 remaining and 5 events on the 31st | Keep the full total. Label the four-item preview “View all 5”. |

`app/overview.tsx:122,197–198,552,569–581` truncates the collection before calculating the count and denominator. It also accepts both card charges and cash payments. `lib/finance.ts:148–202` distinguishes incoming funds, card postings and cash outflows. `app/planning.tsx:310–313` correctly filters cash payments before limiting the preview.

**Fix.** Calculate all events for a named interval, total cash outflows, then take four rows for display. Show card postings separately and include their cash settlement once when due. Show “No cash due” when the denominator is zero. Avoid rounding a small deficit up to “100% covered”. Decide whether today counts as day one. The current inclusive comparison through today + 14 admits 15 calendar dates. I recommend today through day 13 with both dates visible.

**Regression cases.** Test 0, 1, 4, 5 and 20 items, reordered items, a large final payment, a ₹1 shortfall on ₹10,000 due, a card posting and repayment, month-end and a salary-cycle boundary. Compare totals only across identical windows. Changing preview size must never change coverage.

### F2 · P1 · Period surplus reads as a rolling forecast

**Observed + code.** The [Dashboard](2026-12-30/filled-1440.png) labels ₹27,000 a “14-day forecast”. [Monthly budget](2026-12-30/Monthlybudget-1440.png) describes ₹27,000 as surplus through the selected cycle. The first uses `displayPeriod` and the second uses the reporting cycle. `cashMetrics` combines posted and expected flows for the supplied period. It does not compute a rolling 14-day forecast or the final cash balance. See `app/overview.tsx:103–104,133`, `lib/finance.ts:248–283`, `app/planning.tsx:243`.

Use **Projected surplus · 1–31 Dec** with the actual boundaries. Keep “Cash available after bills” separate and deduct the configured buffer explicitly. Verify a payment on 2 January while viewing December and a transfer between owned accounts.

### F3 · P1 · The trend beside net worth measures a different set of assets

**Code.** `lib/finance.ts:356–361` includes manual assets and known debt in net position. `app/overview.tsx:105–115,138–140,208–237` adds investments to the headline but derives its change badge from account balances and portfolio history. The graph has an exclusion note in some cases. The badge beside the headline still appears to describe total net worth.

Move the change badge to “Accounts and investments” until dated asset and debt history supports a comparable net-worth series. If principal is unknown, show “1 loan needs a balance” next to the total and link directly to the loan. Check that a manual asset or a loan changes only the series that includes it.

### F4 · P1 · A budget shortcut can replace existing work

**Code.** `app/planning.tsx:245–251` passes the previous budget directly to save on click. The same table presents plan minus actual as “Remaining” for income and expenses. The fixture shows a negative remaining paycheck even though income arrived.

Preview changes before replacing a populated month and offer undo. Use “Left to spend” for expense limits and “Received / target” for income. Treat an unset plan as “Unplanned”. Verify edited categories, rollover and an empty prior month.

## 2. Security, recovery and privacy

### S1 · P0 · Recovery unlocks the vault but cannot finish a forgotten-passphrase reset

**Observed.** On a disposable vault I generated a recovery key, locked, unlocked with that key, locked again and successfully reused it. The UI calls it one-time. After recovery, Change passphrase requires the old passphrase. The user who forgot it can open the vault but cannot follow the suggested reset. No keys or passphrases are included in the evidence.

- `app/welcome.tsx:163–180` and `app/records.tsx:501–518,743–788` describe the key and request the old passphrase.
- `app/page.tsx:679–718` directs the user to an outdated Settings name. `lib/vault.ts:497–527` reads the device-specific slot without consuming it and rekeying independently requires the current passphrase.
- A saved code depends on its matching local slot. A code by itself is insufficient after loss of that browser profile. Distinguish this from restoring a portable backup.

**Fix.** Define whether the key is reusable or single-use. Offer a dedicated reset after fresh recovery verification. Atomically save the new vault and device library, verify access, then retire obsolete credentials and offer a replacement kit. Keep the last working method available if the operation fails. Test interruption, old-key behavior, reload, a second tab and a missing device slot.

### S2 · P0 · The documented backup path is missing from ordinary Settings

**Observed + code.** The README promises restore previews, automated recovery and a separate device backup (`README.md:58–81`). In this build Security offers credentials and session preferences. Reports offers readable files. The browser test explicitly expects manual backup actions to be absent (`tests/browser-smoke.mjs:192–194`).

| Data | Present behavior | Risk |
|---|---|---|
| Ledger and attached receipts | Encrypted local vault, optional cloud snapshots, explicitly unencrypted ZIP in Receipts | Users still need a portable encrypted alternative. |
| Originals, extracted records and chat | Separate encrypted device records. A device export appears for a different-vault conflict. | A synced ledger can arrive without the source documents and history. |
| Recovery snapshots | Checkpoints for selected actions and cloud reconciliation, capped at 25 in browser storage | No ordinary in-app list or restore action found. Browser storage loss can take these copies too. |

Evidence in `app/records.tsx:399–405,455–571,678–699`, `app/attention.tsx:71,129–130,219–227`, `app/page.tsx:742,890` and `lib/vault.ts:131,171,299,332–365`. Restore utilities exist. The UI does not connect them into the promised everyday journey. This updates the earlier [remediation roadmap](consolidated-remediation-roadmap.md).

**Fix.** Put **Back up and restore** under Security & data. Show the last verified ledger copy, device library coverage, included files, destination and timestamp. Provide encrypted export, restore preview, pre-replacement snapshot and a separate recovery history. Label readable downloads before export. Correct the README immediately. Certify recovery in an empty profile by comparing balances, receipts, originals, extracted rows and chat. Include wrong passphrase, corrupt file, insufficient storage and cancellation with the old workspace intact.

### S3 · P1 · Signed in can look like synced

**Code.** `app/records.tsx:455–471` chooses “Auto-sync active” and “Synced automatically” from an email. `app/attention.tsx:49–110,199–246` owns actual synchronization, failures and conflicts. Its detailed controls render in a portal mounted in Assistant settings (`app/page.tsx:993–998`). A failed automatic attempt is marked attempted before the request. A later focus or revision can retry, but an unchanged, continuously focused workspace has no scheduled retry there.

Move the sync controller outside the dashboard. Publish **On this device**, **Waiting for connection**, **Syncing**, **Synced at …**, **Needs review** or **Failed · Retry** from the last acknowledged revision. Treat authentication as a separate state. Retry transient failures with bounded backoff and reconnect handling. Stop on conflicts. Test successful sign-in followed by a denied request, offline edit, two-device conflict and lost response.

### S4–S8 · Additional safeguards

| ID | Evidence | Recommendation and verification |
|---|---|---|
| S4 · P1 | **Observed + code.** Generate reveals both fields and requests a clipboard write. The reset dialog renders the new passphrase as text. `app/welcome.tsx:82–96`, `app/records.tsx:778–787`. Clipboard success was not tested. | Default to masked inputs. Require separate Reveal and Copy actions. Clear sensitive drafts on close and lock. Verify Generate never writes to the clipboard without Copy. |
| S5 · P1 | **Observed + code.** New vault defaults showed idle lock Off and refresh resume enabled. The wrapping secret is in tab storage, with a wrapped key and expiry in IndexedDB. `app/page.tsx:335–395,592–599`, `lib/vault.ts:17–48`. | Propose a 15-minute idle lock for new vaults and explicit opt-in to resume. Keep current preferences for existing users. Explain shared-device implications. Review same-origin storage access against [OWASP browser storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html). |
| S6 · P1 | **Code.** Lock-on-hide skips the event while busy. Passkey and recovery unlock request extractable keys even when refresh resume is disabled. Rekey completion restores session state without the generation check used by normal save. `app/page.tsx:352–357,667–669,692–695,706–724,750–757`. | Queue lock after pending work and invalidate late completions. Keep the active session key non-extractable after any necessary wrapping. Test tab hide during save, broadcast lock during rotation and every unlock method with resume disabled. These races were not reproduced. |
| S7 · P1 | **Observed.** [Hide amounts still shows 54% of income](2026-12-30/hidden-1440.png). `app/overview.tsx:128–133,271–277` masks currency while rendering the rate. The smoke assertion at `tests/browser-smoke.mjs:540–542` checks the rupee symbol and chart. | If intended for screen sharing, hide derived values and status colors too. Check visible text, accessible names, tooltips and print output. Distinguish masking from locking. |
| S8 · P1 | **Code.** Recent chat defaults on. For a cloud answer the last four turns can accompany the question and selected facts. Public search sends a topic through a separate path. `app/assistant.tsx:117–121,206–245,359–367`. | Use an explicit “On device / Cloud” control independent of backup. Start recent chat off. Preview the actual fields and turns before the first cloud send. Retain the existing specialist approval and transaction review steps. Test that changing sync alone cannot silently opt users into chat sharing. |

## 3. Settings redesign

**Observed.** The [desktop view](2026-12-30/settings-1440.png) places an app rail, page brief, Settings list, repeated section banner and two promotional theme cards before the practical controls. On a [390 × 844 screen](2026-12-30/settings-390.png), the tab list measured **1,184 px inside 358 px** with its scrollbar hidden. The selected panel began at y=344. After resizing with [Security selected](2026-12-30/security-390.png), only Display and Assistant were visible in the tab strip. Changing rollover months from 12 to 19, switching to Reminders and returning restored 12 without warning.

`app/settings.tsx:7–67` defines seven destinations and remounts the active panel. `app/atlas-surfaces.css:1203–1217` hides the scrollbars. `lib/navigation.ts:53–67` and `app/records.tsx:644–677` support seven layout presets, a collapse option, 21 optional section checkboxes, six dashboard switches and reordering. Some are already inside disclosures. The problem is how much permanent configuration a user must understand to personalize a simple workspace.

<p>
  <img src="2026-12-30/settings-390.png" width="235" alt="Phone Settings with only two section names visible in the horizontal strip">
  <img src="2026-12-30/Transactions-390.png" width="235" alt="Phone Transactions with the floating Assistant covering the first amount">
  <img src="2026-12-30/Paymentcalendar-390.png" width="235" alt="Phone Payment calendar with filters at the bottom of the first screen">
</p>

### Proposed Settings home

Use a plain list with live summaries. Show all four rows on a 390 px screen without horizontal scrolling. On desktop use a narrow list and one detail pane. On mobile push a detail page with Back, a meaningful title and a focus return target. Remove the page brief and duplicate description banner here.

| Destination | First controls | Secondary details |
|---|---|---|
| **Security & data** | Lock, passkey, recovery status, last verified backup | Passphrase, restore, recovery history, Google connection and ledger sync with conflict resolution |
| **Preferences** | System / Light / Dark, reduced motion, default reporting cycle | Cycle start and accessible display options |
| **Reminders** | In-app reminders, system reminders and current permission | Explain “while open and unlocked”. Offer a test and a recovery path for denied permission. |
| **Assistant & privacy** | On-device or cloud, recent chat, public search | Data preview, clear local history, usage and budget when available |

**Example summaries for a new local workspace** — “Security & data · No verified backup”, “Preferences · System theme, calendar month”, “Reminders · In app”, “Assistant & privacy · On device”. Highlight only the issue needing action.

### Disposition of every current group

| Current group | Keep, move or remove from Settings |
|---|---|
| Display & navigation | Keep theme and motion. Replace branded theme swatches with a compact selector. Keep collapse on the desktop rail. Put **Edit dashboard** on Dashboard and **Pin to sidebar** on destinations. Retire seven-way placement and manual global ordering from the default UI. |
| Assistant & cloud | Move Google connection, sync and conflict review to Security & data. Keep provider usage in Assistant details. Hide cloud-only controls when unavailable. |
| Reporting & budgets | Retain the reporting basis and cycle start in Preferences. Move rollover to Budget, cash buffer to Salary & transfers, and manual assets to Net worth. Link the reporting date to salary settings when aligned. |
| Reminders | Replace separate Enable and Pause buttons with one stateful switch plus permission status. Keep system permission requests user initiated. |
| Transaction tools | Move categories and templates to Transactions. Put bill matching in Bills and verified posting rules beside statement review. Preview category merge impact before applying. |
| Security & cloud sync | Lead with protection and recovery. Replace duplicated technical sync descriptions with one revision-aware status. Require confirmation for removing a recovery method (`app/records.tsx:531–553`). |
| Reports & exports | Make Reports the destination for printable statements, monthly CSV, transaction CSV and workbook. Move revision history to Security & data. Label the period or “All dates” and whether the file is readable. |

**Save behavior.** Save individual switches immediately with inline status and rollback on failure. Keep a single Save / Cancel bar for related fields. Preserve drafts when navigating inside Settings, and explicitly handle unsaved edits before leaving. Use stable subsection routes such as `#/settings/security`. Do not put account names, financial searches or secrets in URLs.

**Migration.** Preserve existing IDs and preferences on read. Translate placement and order into desktop defaults plus pinned items. Offer “Reset layout” with preview. Keep old links as redirects and make hidden tools searchable. Do not silently overwrite saved layouts or carry desktop placement into phone navigation.

## 4. Screen-by-screen review

### Entry, navigation and mobile

| Journey | What I found | Redesign |
|---|---|---|
| [Create](2026-12-30/create-390.png) and [unlock](2026-12-30/unlock-390.png) | **Observed.** Both screens invite Google sign-in in a local-only build with no Google button. The desktop story repeats encryption details, an edition badge and automatic cloud claims. `app/welcome.tsx:73–77,99–156` | One restrained mark, one heading and the local form. Use “Your records stay in this browser. Keep your passphrase safe.” Offer “Connect Google for sync” only if available. Explain that Google does not replace the vault credential. Show recovery setup immediately after first unlock. |
| [Empty dashboard](2026-12-30/empty-1440.png) | **Observed.** ₹0 totals, blank chart, “all caught up” and several empty modules imply that an unconfigured account is healthy. | Replace the empty analytics with **Add your first account**, **Import a statement** and a compact protection checklist. Reveal charts only when useful data exists. |
| [Populated dashboard](2026-12-30/filled-1440.png) | **Observed.** A reminder can appear in Atlas Brief and Schedule while a third prompt asks for review. The toolbar, sidebar and floating Assistant duplicate entry points. | One balance summary, next payment with shortfall, one prioritized review list, five recent movements. Put detailed analytics below or in Insights. Give every exception a direct resolution action. |
| [Phone dashboard](2026-12-30/filled-390.png) | **Observed.** Atlas Brief consumes the first large panel, net worth starts around y=490 and the floating Assistant covers the chart endpoint. The main scroll area was 2,643 px tall. | Put the amount, date and next due item first. Collapse the brief to “2 items to review”. Move Assistant into Search or More. Preserve a single bottom dock with a reserved safe area. |
| [Phone transactions](2026-12-30/Transactions-390.png) | **Observed.** New transaction, group navigation, page brief, a second heading, Split payment, filters and a table header precede the first row. The rightmost amount is covered. | Use one-line date groups and two-line rows with description, category and right-aligned amount. Move split to Add, put secondary filters in a sheet and keep the active filters visible. Open details by tapping the row or pressing Enter. |
| [Phone calendar](2026-12-30/Paymentcalendar-390.png) | **Observed.** The date grid starts below the first viewport. The section strip cuts off the active destination and Assistant overlaps the filter row. | Lead with the next due item and a compact seven-day agenda. Offer month and list views with a shared date. Distinguish card postings from cash due. |

**Navigation proposal.** On desktop use Home, Transactions, Payments, Accounts, Plan and More. Keep global search, Lock and Settings reachable. On mobile use Home, Activity, Add, Payments and More. Add opens a short chooser for transaction, transfer, statement or reminder. Let the current screen supply the primary action. Avoid repeating “New transaction” beside “Add a bill”, “Add instrument” or “Import documents”. Keep keyboard shortcuts and native dialog focus restoration.

`app/shell.tsx:118–174` uses buttons for destinations. `app/page.tsx:360–374,808–822,942–952` handles history, page actions and the generic brief. `app/assistant.tsx:392–393` adds the launcher. Use links for navigable destinations, buttons for actions, a consistent Back stack, and a single location for each global utility. Keep the existing skip link. On device lock, clear transient drafts containing sensitive data.

### Other workflows

These recommendations combine the Chrome walkthrough with source review. Items described as checks need broader behavioral tests.

| Screens | Finding and proposed change | Source |
|---|---|---|
| Accounts, Debt & credit | “Edit / confirm balance” combines identity and a dated financial adjustment. Separate Rename from Reconcile. Show the adjustment preview and identify unconfirmed principal with its last verified date. | `app/page.tsx:968–974,999–1016`, `lib/finance.ts:331–361` |
| [Card statements](2026-12-30/Cardstatements-1440.png), EMIs & recoveries | A new card shows four zero metrics, empty tables and a recording form further down. Start with Import or Record statement. Group pending, cleared and reversed items. Keep personal EMIs separate from money lent. | `app/statements.tsx:20–101`, `app/planning.tsx:166–193` |
| Bills & policies, Salary & transfers, Daily hub | Different views answer related funding questions. Show one due item with source account, scheduled date and payment state. Link to a funding preview and keep transfers subject to explicit confirmation. Explain how cash buffer affects daily room. | `app/planning.tsx:46–103,348–434`, `lib/finance.ts:364–383` |
| Budget, Goals, 12-month plan, Insights | Nine budget figures compete with the category plan. Keep three summary numbers and expand EMI detail on demand. Separate goal allocations from cash balances and forecast assumptions from recorded flows. | `app/planning.tsx:243–254,434–476`, `app/overview.tsx:142–195` |
| Reconciliation, Documents | Two statement entry paths offer account selection and review with different flows. Use one import queue with steps File → Account → Review → Post. Retain password prompts, duplicate checks, exceptions and explicit approval. Keep an accessible “Resume review” path. | `app/records.tsx:239–355`, `app/documents.tsx:127–184` |
| Cashback, Receipts | The purchase picker caps expenses at 500 and the receipt selector caps transactions at 1,000. Older entries disappear from those pickers. Replace with paged date and merchant search. Test selecting an older transaction. | `app/records.tsx:385,404` |
| Monthly report and exports | Settings offers “Print this view” using the current window. Users need a predictable report with the selected dates. Route to print preview and make the scope of all-period exports explicit. | `app/records.tsx:678–699` |
| Tax, Investments, Vehicles | The global month can appear next to a different time basis, particularly the tax year. Use financial year for tax, valuation date and price age for holdings, renewal date and linked costs for vehicles. Keep source and assumption disclosures beside estimates. | `app/page.tsx:915–944`, `app/assets.tsx:20–77`, `api/market.mjs:62–76` |
| [Assistant](2026-12-30/assistant-390.png) | **Observed.** Asking “What are my savings?” with Dashboard and Goals attached returned the same date range and ₹28,000 twice. Deduplicate matching metric, period and scope, retain both source links, and explain differing figures. | `lib/assistant.ts:71–85`, `app/assistant.tsx:206–249` |
| [Demo](2026-12-30/demo-security-1440.png) | **Observed.** Lock reopens Settings. Security recommends a hidden Assistant & cloud section and shows credential management. The demo uses a public fixture key. README also advertises demo Assistant answers. | `app/page.tsx:494–508,858–859,950,993–998,1045`, `README.md:5` |

For the demo use **Exit demo** and **Reset sample data**, hide real credential setup, make the sample-only warning persistent, and explain what resets. Keep real documents out of sample onboarding. Derive capability visibility from one policy shared by routes, search, UI copy and platform entry points.

## 5. Visual design and motion

Keep the dark green identity and compass. Use the curve motif once on entry, then let the numbers and the user's own cash-flow history carry the visual design. Remove background patterns from working tables. Stop using a different tinted badge, border and icon background for every module.

### Proposed phone layout

```text
Finance Atlas                      Search   Lock
December 2026                                  ▾

Available after upcoming bills
₹600 short
₹400 available  ·  ₹1,000 due
[████████░░░░░░░░░░░░] 40% covered
Review 5 payments                              ›

Needs attention                                2
Confirm loan balance                           ›
Review statement                               ›

Recent activity                          See all
Groceries                              −₹820.00
Food · Today

Home       Activity       Add       Payments       More
```

The figures illustrate the five-payment test. The review tasks and activity are illustrative. Display the as-of date, interval and any reserved cash in the expanded breakdown. A shortfall deserves the strongest emphasis. When there is no shortfall the headline can return to the user's preferred balance.

| Element | Proposed specification |
|---|---|
| Surfaces | Warm off-white canvas, white working surface, near-black green text, one deep teal action color. One elevated layer for menus and dialogs. Use separators for rows. Limit tinted fills to actionable status. |
| Typography | One sans family with tabular numbers, 32–40 px balance, 22–28 px page title, 16 px body and 13–14 px supporting text. Use consistent Indian currency grouping, date helpers and aligned decimals. Preserve full precision in details. |
| Layout | 8 px spacing rhythm, 16 px phone gutters, 24–32 px desktop gutters, 10–14 px radii. Use a broad main column plus one narrow due list on desktop. Stack in decision order on mobile. |
| Forms | Visible labels, short examples, clear validation beside the failing field. Focus the first invalid field. One primary submit action and a persistent error when saving fails. |
| Interaction | Aim for 44 px touch controls, a visible focus ring and no overlap at 320, 390, 768, 1024 or 1440 px. Test 200% zoom, long names, large amounts and the software keyboard. The 44 px design target exceeds [WCAG 2.2's 24 px minimum and exceptions](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). |

**Specific contrast defect.** In the [light demo](2026-12-30/demo-1440.png), “My cards” is nearly invisible. `app/atlas-design.css:204–207` sets near-white text on `--hero`. `app/atlas-surfaces.css:21,64` makes that gradient light in one theme. The declared foreground `#f3f6fa` against its three light stops gives approximately **1.01–1.08:1** calculated from the CSS colors. Use a matching foreground token per surface and verify text over the rendered gradient in both themes against [WCAG contrast minimums](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

### Motion that helps the user follow a change

| Event | Behavior | Reduced motion |
|---|---|---|
| Unlock | Fade the shell in once over 180 ms. Show meaningful progress during longer operations. | Immediate content and status text |
| Change period | Move the selected marker over 140 ms and crossfade updated values together. Keep numbers stationary while reading. | Immediate replacement |
| Open transaction or filter | Slide a sheet 12 px into place over 180–220 ms, retain scroll and return focus on close. | Immediate sheet with focus transfer |
| Save or reconcile | Replace pending state with a 120 ms check and “Saved on this device”. Show remote success only after acknowledgement. | Same text in a live region |
| Review chart | Highlight a chosen point on hover, tap or keyboard. Reveal a new series once, within 240 ms. | Static series and accessible data table |

Reuse Motion and the existing primitives. Prefer opacity and transforms. Avoid animating the entire dashboard on every edit, continuous background drift and rolling currency digits during reconciliation. The entry already includes 42-second drift and 90-second rotation (`app/atlas-surfaces.css:294,1721–1725`). The Settings indicator reads the OS preference alone (`app/settings.tsx:35–49`) and the usage bar passes `reduced={false}` (`app/assistant.tsx:98`). Use one effective motion setting across CSS and React. Verify both the OS setting and the in-app switch against [W3C guidance for motion from interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html).

## 6. Architecture and operations

### Current system and boundaries

```text
Next.js static export → Browser / Tauri WebView2 / Android WebView
  ├─ React workspace → TypeScript finance calculations and validation
  │    ├─ IndexedDB workspace          encrypted ledger and receipts
  │    ├─ IndexedDB deviceRecords      originals, extracted rows, local chat
  │    └─ snapshots and preferences    checkpoints, credential slots, sync base
  └─ Where configured, Firebase Auth → Fastify owner API
       ├─ Firestore                    revision metadata, pairing, usage, limits
       ├─ Cloud Storage                encrypted ledger snapshots
       ├─ Private FastAPI worker       AI requests to configured providers
       └─ Market providers             public instrument lookups
```

**Preserve.** Static hosting is a reasonable fit for this personal, single-owner app. The ledger validates changes locally, enforces historical constraints and checks stale revisions. Passkeys require user verification. The API verifies Firebase tokens with revocation checking, compares the owner UID, validates snapshot metadata, checks object integrity, applies shared limits and returns generic service errors. The desktop exchange uses a short-lived challenge and consumes the ticket transactionally. Keep these boundaries and the separation between encrypted ledger sync and approved AI inputs.

Sources include `next.config.ts:3–8`, `app/page.tsx:732–758`, `lib/passkey.ts:115–147,171–200`, `api/main.mjs:49–90`, `api/app.mjs:28–84`, `api/cloud-routes.mjs:51–101` and `api/cloud-store.mjs:8–67`.

### Backend and data integrity

| Priority | Finding | Architectural action and acceptance test |
|---|---|---|
| P1 | **Code.** Original bytes, document index, ledger and final row outcomes are separate writes. The original can be saved before the 100-document index check. The ledger can commit before the review metadata. `app/documents.tsx:17–26,135–136,165–184`, `app/records.tsx:335–351`, `lib/vault.ts:105–129`. | Preflight capacity. Prepare encrypted objects before committing. Use one transaction where possible or a resumable import record with stable row IDs. Simulate interruption after each write, retry and prove one posting, one accessible original and accurate review state. Keep existing duplicate checks. |
| P1 | **Code.** A previously stored revision can return replay success before the current cloud head is checked. The client treats the matching revision as confirmation. `api/cloud-store.mjs:20–29,37–45`, `lib/cloud-sync.ts:29–40`, `app/attention.tsx:79–92`. | Distinguish “revision stored” from “current head”. Return the authoritative head or re-read it after replay. Test a lost response for A, a second device advancing to B, then a retry of A. Preserve B and show a refresh or conflict as appropriate. |
| P1 | **Code.** Device records have no per-record revision check. Document indexing uses Web Locks where available. Chat saves a whole history array. Two open sessions could overwrite changes. `lib/vault.ts:105–129`, `app/documents.tsx:17–26`, `app/assistant.tsx:246–249`. | Version device records or append conversation events by stable ID. Test concurrent uploads, independent chats, clear history during a pending request and rotation during import. |
| P2 | **Code + verify.** Snapshot objects are saved before Firestore metadata. Conflict cleanup is best effort. The inventory script counts unreferenced objects. An external retention schedule was not verified. `api/cloud-store.mjs:30–50`, `api/scripts/snapshot-inventory.mjs:10–41`. | Define the retention horizon and restore objectives. Track unreferenced bytes and failed cleanup. Protect the current head and referenced history. Start with read-only inventory and a restore drill before enabling any cleanup. |
| P2 | **Code.** Each analysis reserves daily capacity before the model call. The worker invocation may finish with unknown cost. `api/cloud-routes.mjs:93–101`, `api/main.mjs:52–70`, `api/assistant.mjs:119–169`. | Explain whether the limit counts attempts or successes. Report estimated, confirmed and unknown costs separately. Test timeouts, provider refusal and retry idempotency. Keep financial content out of operational logs. |
| P2 | **Code.** The agent event endpoint makes an internal HTTP-style call to the chat route and emits one completed answer. The UI has no incremental provider output. `api/ag-ui.mjs:7–42`. | Extract one shared authorized chat operation, keep input validation and budget accounting explicit, and instrument end-to-end cancellation. Use progress and Cancel while waiting. Test one request consumes one intended budget reservation. |
| P2 | **Code.** Provider failures can become an empty map or null quotes. `api/market.mjs:62–76`. | Return partial-result reasons and valuation timestamps. Separate missing coverage, stale data and temporary outage. Verify a failed provider cannot overwrite an earlier known price with zero. |

### Security boundaries and deployment

The supplied Firestore rules deny every direct client read and write, including create, update and delete. No document field grants privileges. Under this design the API is responsible for authorization, input limits and ownership. [Firebase's server client documentation](https://firebase.google.com/docs/firestore/security/get-started) explains why IAM must also be reviewed.

```json
{
  "score": 5,
  "summary": "The checked-in Firestore client rule is appropriate for API-only access. This score covers firestore.rules alone.",
  "findings": []
}
```

- **P1 · Verify deployment parity.** `firestore.rules:1–8` is deny-all. `.github/workflows/deploy-staging.yml:65–86` configures the private worker, public API and deploys **hosting only** through Firebase. Confirm the deployed rules match source through a separate managed step. Verify service-account permissions, bucket privacy and worker invoker bindings. Add emulator checks for anonymous and authenticated direct access. No live IAM or exposure finding is asserted.
- **P1 · Keep the single-owner contract explicit.** `api/app.mjs:71–82` and `api/cloud-store.mjs:3–7` bind the API to one owner. Explain this before Google sign-in. If multi-user use is planned, first design per-user data paths, authorization tests, quotas and deletion. Never broaden the UID check alone.
- **P2 · Verify operations.** The API has structured request metadata and shared rate limiting. Measure rate-limit bucket behavior behind the actual hosting proxy, endpoint latency, conflict frequency, backup age, failed imports and AI budget failures. Use request IDs and counts. Exclude prompts, account identifiers, balances, filenames and document text. Set a release gate for restore drills and rollback of web, API and worker revisions together.
- **P2 · Build and dependencies.** Keep the CSP hashes generated by `scripts/prepare-hosting.mjs:8–24`. Test them for each build flavor. CI includes npm, Python and container audits in `.github/workflows/checks.yml`. This review did not establish current dependency advisory status. Keep release-specific security scans and artifact provenance attached to the build.

### Frontend engineering

1. **Separate session, sync and rendering.** `app/page.tsx:272–395,585–803,917–1045` owns unlock, save, navigation, timers, history and most view composition. The dashboard remains mounted while hidden. Its attention panel also owns sync. Extract the session lifecycle and a revision-aware sync controller first. Then unmount inactive analytics and lazy-load document, reporting and assistant screens. Confirm background sync remains active from any screen.
2. **Share metric definitions.** Introduce typed results containing amount in minor units, start and end dates, as-of date, completeness and source records. Dashboard, Calendar, Budget, Assistant and export should consume the same definitions. Keep financial computation outside React components. Preserve checks for reversals and double counting.
3. **Reduce the write cost of preferences.** `app/page.tsx:732–758,934–939` runs the ledger save path for actions such as masking and switching theme. This clones, validates, records an audit entry and encrypts a new revision. Mask immediately in transient UI state even if persistence fails. Separate device appearance from financial settings. Keep per-vault preferences scoped correctly.
4. **Consolidate styles.** `app/layout.tsx:3–6` imports four global stylesheets totaling 245,329 source bytes. This is a maintenance measure, not a transfer-size measurement. `app/ui-provider.tsx:3–9` provides Chakra, while Ark tabs, Motion and custom CSS coexist. Set one token contract for paired foreground/background, spacing, radius, focus and motion. Migrate navigation, rows, tables, status, dialogs and empty states incrementally.
5. **Measure before optimizing.** Profile synthetic ledgers with 1,000, 10,000 and 50,000 entries, large attachments and a 5,000-row import. Record unlock, save, filter, period switch, chart render, memory and long tasks on a mid-range phone. Retain transaction pagination (`app/transactions.tsx:29`) and review pagination (`app/records.tsx:326`). Check initial JavaScript and repeated aggregate work separately. No production performance baseline was collected.

### Native and distribution parity

| Platform | Current evidence | Release requirement |
|---|---|---|
| Android | `app/android/page.tsx:13–38` promises Google sync. `docs/ANDROID.md:16` instructs an export without cloud variables. `android/AndroidManifest.xml:1–17` has no internet permission. `scripts/build-android.mjs:30–40,54–62` restricts connections and adds SMS permission only for Inbox. `android/src/app/financeatlas/mobile/MainActivity.java:56–110` serves local assets and blocks nonlocal requests. | Describe this build as local-only until signed-device verification supports a different claim. Keep share-only as default. Test permission denial, SMS review, app backgrounding and export. Both local exports contained download links but no APKs in `out/android`. Gate download links on signed artifact availability and verify both files before distribution. Live hosting was not checked. |
| Windows | `src-tauri/tauri.conf.json:6–38` uses the static export. Native backup commands exist in `src-tauri/src/lib.rs:62–95`. Pairing flows through `app/connect/page.tsx:9–44` and `src-tauri/src/cloud_auth.rs:70`. | Test a packaged build with expired and cancelled pairing, file picker cancellation, folder permission loss, backup verification and recovery. Show only native actions wired into that build. |
| Web and demo | The pre-existing `out/` opened the demo. `scripts/prepare-hosting.mjs` records version, revision and build time. A matching revision does not identify the intended product mode. | Include build flavor and enabled capabilities in non-secret release metadata. Check the private welcome screen and fictional demo banner separately before publication. |

## 7. Delivery and verification

### Suggested sequence

| Stage | Owners | Exit condition |
|---|---|---|
| 1 · Protect decisions and recovery | Finance logic, vault, QA | Five-payment fixture passes, intervals are explicit, forgotten-passphrase recovery completes, clean-profile restore is verified. Correct misleading documentation and hide unsupported controls immediately. |
| 2 · Make state dependable | Platform, API, frontend | One sync status across all pages. Failures and conflicts survive navigation. No forgotten imports after interruption. Masking and lock race tests pass. |
| 3 · Simplify the working screens | Product, design, frontend | Four Settings rows fit on a phone. No silent draft loss. First transaction and next payment are visible without a competing overlay. One primary action per page. |
| 4 · Refine the system | Design, accessibility, QA | Paired colors pass contrast, motion respects both preferences, keyboard focus is visible, all 24 destinations remain reachable and release variants pass their own checks. |

**Usability test proposal.** Give participants a fictional ledger. Ask them to create an account, import a statement, find what is due, identify a shortfall, change auto-lock and explain which data would survive losing the device. Record unaided completion, wrong turns and time. A successful redesign lets a person state the correct shortfall and backup scope without help. Test the current version first for comparison.

### What was actually checked

| Check | Outcome |
|---|---|
| TypeScript | `npm.cmd run check -- --incremental false` completed without diagnostics. |
| Application tests | `npm.cmd test` reported 74 passed, 6 skipped, 0 failed. Skips require the optional legacy HTML reference. |
| Backend | `npm.cmd --prefix api test` reported 29 passed. Worker tests using `agent/.venv/Scripts/python.exe -B -m unittest discover -s agent` reported 10 passed with a test-client deprecation warning. |
| Private build | Isolated source copy, Next.js 16.4.6 static export with Webpack, demo off, local-only. Hosting hashes generated. Build passed with a named JSON import warning in `app/android/page.tsx:1`. Local Node was 25.8.1, CI targets 24. |
| Chrome | `npm.cmd run test:browser` passed on the private build. Its route checks exercise 24 screens at 1440 and 390 px in light and dark modes. Entry checks include 320 px. Additional temporary Chrome checks exercised create, unlock, recovery, demo, Settings draft loss, privacy, five payments and visual review at 1440 × 900 and 390 × 844 CSS px. No real records were used. |
| Evidence | The linked images are local Chrome captures with fictional data. Desktop captures use reduced raster resolution. The extra checks were exploratory and have not been added to the permanent suite. |
| Limits | Local review only. No production sign-in, live provider calls, live hosting verification, deployed IAM inspection, penetration testing, hardware passkey enrollment, physical device testing or screen-reader certification. The hosting verifier needs a staging URL and expected revision. No production outage or breach is inferred. |

The existing browser suite checks route headings, document width and important workflows. It can still pass when a floating button obscures a balance, a horizontal tab list hides Security or different views disagree about a payment. Add direct assertions for unobstructed amounts, visible selected tabs, masked derived values, draft persistence, sync acknowledgement and cross-screen totals. Keep the screenshot comparisons based on synthetic data.
