# Finance Atlas — UI Reimagination: Design Specification

Status: concept direction (generated imagery + rules). Two approved directions share one
information architecture, one component inventory, and one icon system — they differ in
surface treatment. Fictional data only in all imagery (INR, synthetic merchants).

Companion images: `images/` (see §9 image index). Source screens reviewed:
`docs/screenshots/welcome.png`, `docs/screenshots/assistant.png`,
`docs/reviews/2026-12-30/updated/*` (desktop 1440 + mobile 390).

---

## 1. The two directions

### Direction A — Clean Fintech (primary)
Calm, bright, precise. Warm paper background, ink-navy text, one emerald action color,
sage tint surfaces, thin 1px borders, generous whitespace, tabular numerals.
Reference in set: `01-welcome-unlock-clean`, `02-dashboard-clean`,
`03-transactions-clean`, `04-payment-calendar-clean`, `05-assistant-clean`.

### Direction B — Editorial (accent / hero surfaces)
Bold Swiss-editorial energy on the same layouts: oversized display type, vivid color
blocks (emerald/teal/amber/coral), black-ink 1.5px keylines, contour-globe motif used
loudly (welcome, dashboard hero, empty states, mobile splash).
Use for: Welcome, Dashboard hero card, Goals, marketing/demo surfaces.
Rules carry over 1:1 — components, spacing, icon grid are identical; only color/type
treatment changes. Never mix editorial loudness into dense tables (Reconciliation,
Documents, Settings) — those stay Direction A.

**Shared rule:** both directions must also work inverted (dark). Clean-dark = ink-navy
surfaces (#0B1F3A family) with the same emerald/gold accents; Editorial-dark = same
vivid blocks on near-black ink.

## 2. Color tokens

| Token | Clean | Editorial use |
|---|---|---|
| `--paper` | `#FAFAF7` | `#FFF6E9` warm cream |
| `--ink` | `#0B1F3A` | `#101410` |
| `--ink-2` (secondary text) | `#5A6B7C` | `#4A5548` |
| `--line` | `#E3E7E0` | `#101410` (keyline) |
| `--primary` | `#0E7A5F` emerald | `#0E7A5F` |
| `--primary-ink` (on primary) | `#FFFFFF` | `#FFFFFF` |
| `--sage` (tint surface) | `#DCEDE3` | `#BFE3CF` |
| `--gold` | `#E3B341` | `#F2B705` |
| `--coral` (expense/negative) | `#C0392B` muted red | `#E4572E` |
| `--amber` (warn/due soon) | `#B7791F` | `#F2A007` |
| `--sky` (info/links) | `#2563EB` | `#1D4ED8` |
| `--networth-strip` | white surface, ink amount, inline sparkline | ink strip `#101410`, gold sparkline, emerald offset shadow |
| `--radius-card` | 16px | 20px with 1.5px ink border |
| `--radius-control` | 10px | 999px pills for actions |

Semantic mapping (unchanged from current app behavior):
income/positive = emerald, expense = coral/ink, due-soon = amber, overdue = coral solid,
pending/projected = hatched or dashed outline (never solid — actual vs projected must be
visually distinct at a glance).

## 3. Typography

- Display (headlines, Welcome, hero figures): tight grotesk, −2% tracking
  (Inter Tight / "General Sans"); Editorial: same family at larger scale, uppercase
  micro-labels, italic serif accent word allowed **only** on Welcome.
- UI text: Inter-like sans, 14px base, 13px table, 12px captions.
- Numbers: tabular figures everywhere money appears; Indian digit grouping (₹1,67,900.00).
- Micro-labels: 11px uppercase, letter-spaced, secondary color ("KNOWN NET WORTH", "ATLAS BRIEF").

## 4. Logo & icon system

**Logo:** compass-globe mark (contour circles + needle) in a rounded square.
Variants: app-icon (emerald tile, white mark), monochrome ink, horizontal lockup.
Never redraw the globe freehand — one master path, scaled. See `06-logo-icon-system.png`.

**Icons:** one family — 20px grid, 1.5px stroke, rounded caps/joins, optical alignment.
View icons (from `lib/navigation.ts`) and their tone (clean = ink; editorial = filled
tile in tone color behind the glyph):

| View | Icon | Tone |
|---|---|---|
| Overview | dashboard/compass | indigo |
| Daily hub | activity pulse | teal |
| Transactions | arrows exchange | emerald |
| Accounts | vault/landmark | sky |
| Card statements | credit card | cobalt |
| Bills & policies | schedule/calendar-check | amber |
| EMIs & recoveries | activity/percent | violet |
| Monthly budget | wallet | rose |
| Payment calendar | calendar | amber |
| Salary & transfers | transfer arrows | sky |
| Goals | target | pink |
| 12-month plan | chart line | cobalt |
| Insights | magnifier-chart | indigo |
| Debt & credit | card-percent | orange |
| Reconciliation | shield-check | teal |
| Cashback | coin/income | emerald |
| Receipts | receipt | orange |
| Monthly report | document-chart | violet |
| Documents | folder/file | amber |
| Tax | percent-file | teal |
| Investments | trending-up | cobalt |
| Vehicles | car | rose |
| Assistant | sparkle-chat | emerald |
| Data & settings | sliders | indigo |

**Action/utility icons (complete set):** search, bell, eye / eye-off (privacy),
settings gear, lock, unlock, key/passkey, plus, chevron-left/right/down, x-close,
check, download, upload, refresh, filter, calendar-plus, attach/paperclip,
document, trash, edit/pencil, external-link, arrow-up (send), info, warning-triangle,
clock, star (favourite), more-ellipsis, shield, fingerprint, grid-menu, minus,
sort arrows, printer, share, copy. All from the same stroke family — no mixed icon fonts.

## 5. App shell (both directions)

- **Left rail (desktop):** logo lockup → primary 5 (Dashboard, Transactions, Payment
  calendar, Accounts, Goals) → grouped sections (Activity, Net worth, Payments,
  Planning, Records) → pinned bottom stack (Atlas Brief, Assistant, Settings,
  Lock workspace). Collapsible to icon rail; customization (order/hide) preserved.
- **Topbar:** Back, workspace search (`Ctrl K`), period selector, privacy eye,
  reminders bell, settings. One calm row; no duplicated nav.
- **Atlas Brief rail:** right-side (desktop) summary card stack — reminders first,
  then "Cash due in 14 days" coverage bar, then next due item. This is the
  product's signature surface; keep it in both directions.
- **Mobile:** bottom tab bar = 5 primaries + centre "+ Add" action button; groups
  collapse into a "More" sheet. Amount-first quick-add is a first-class flow.

## 6. Component inventory

Core: Button (primary emerald pill / secondary outline / ghost / danger),
Input + labelled field, Select, Search, FilterChip (multi), Toggle/Switch,
SegmentedControl (period: Calendar month | Salary cycle), DateRange, Tabs,
Table (sticky header, zebra-less, row hover, right-aligned tabular amounts),
Pagination, Card, KPI stat, ProgressCoverage bar, Badge/status dot
(recorded/pending/projected/overdue), Avatar-initial for accounts, Dialog/Editor
(native `<dialog>` pattern, focus restore), Drawer (quick-add, transaction detail),
Toast + Undo, EmptyState (contour motif), Skeleton rows, Banner (info/warn/danger),
Accordion section, CalendarMonth grid, ChatBubble (user sage / assistant card),
ContextChip, DraftReviewCard (assistant/import suggestions with Review/Discard),
SettingsRow (label, hint, control), Slider (what-if), Stepper (amount), Tooltip,
CommandPalette (Ctrl K), SplitButton import menu.

States required per component: default, hover, focus-visible ring (2px primary offset),
disabled, loading (skeleton/spinner), error (coral border + message), success flash.

## 7. Per-view redesign notes (all views, every option)

Navigation model is unchanged (`lib/navigation.ts` views + groups). For each view:
purpose → hero element → primary actions/options.

1. **Overview (Dashboard)** — No big hero tile (removed after review): a compact
   net-worth strip (amount, freshness, cash/investments/debt split, inline sparkline),
   with the full trend chart living inside the Live pulse card. KPIs: Income, Spending,
   Net savings (+% of income), Projected surplus. Live-pulse tabs: Cashflow /
   Categories / Accounts (compute only active tab). Right rail: Atlas Brief,
   coverage schedule, cards preview. Actions: Import statement, New transaction.
2. **Daily hub** — Day-grouped timeline; hero = today's agenda card; filters by
   type/status; spending-room figure pinned at top.
3. **Transactions** — Table + filters (search, type, account, tag, period);
   amount-first quick-add drawer; split-payment and template entry points;
   row actions: edit, reverse (with reason), attach receipt, duplicate-check badge.
   Pagination 50/page. (Image `03`.)
4. **Accounts** — Account cards with calculated balance, last-reconciled age,
   confirm-balance action (show calculated vs confirmed delta explicitly),
   opening balance/date, card account → link to statements.
5. **Card statements** — Statement selector by cycle; totals grid/list toggle;
   pay-outstanding / link repayment / partial-payment actions, reversal for
   corrections with reason; utilisation bar per card; EMI reservations listed.
6. **Bills & policies** — Plan cards (schedule, next due, amount), pending vs
   cleared payments, link-existing-debit and unique auto-debit match actions,
   archive/restore; policy coverage detail panel; renewal countdown badges.
7. **EMIs & recoveries** — Loan schedule table with paid/remaining progress,
   record installment, Money Given plans visually separated (lent ≠ debt),
   recoveries list, prepay slider (interest saved) where rate is known.
8. **Monthly budget** — Category rows: plan vs actual cash outflow, expected
   outflow, rollover indicator, copy-from-prior-period, per-category edit;
   EMI paid/remaining summary strip.
9. **Payment calendar** — Month grid + day agenda (image `04`); filters
   Bills/EMIs/Card dues; 14-day coverage + safe-to-spend summary pinned.
10. **Salary & transfers** — Expected vs actual salary card, funding plan per
    linked account (shortfall flagged), record actual transfer action,
    weekend-adjusted date shown explicitly.
11. **Goals** — Goal cards with progress ring, allocation action, target-date
    editor; emergency-fund suggested target from median outflow; what-if slider.
12. **12-month plan** — Forecast chart (actual vs projected dashed), period table,
    assumptions panel (editable, versioned), export.
13. **Insights** — Category/merchant/tag breakdowns, recurring-payment monthly
    equivalents list, subscription price-change flags, anomaly callouts.
14. **Debt & credit** — Net-position table with dated-snapshot freshness per loan,
    card credit-assets, payoff simulator (extra-payment slider → debt-free date,
    "unknown APR" declared when missing).
15. **Reconciliation** — Upload dropzone, column-mapping step, preview table with
    per-row category/type/link actions, duplicate warnings, automation rules
    summary; stays Direction A (table-dense).
16. **Cashback** — Per-card earned/pending/expiring list with expiry countdowns;
    best-card hint per top category.
17. **Receipts** — Attachment grid tied to transactions, upload, OCR/split
    placeholders clearly marked; storage usage meter (of 15 MB).
18. **Monthly report** — Printable A4 preview (print stylesheet), period controls,
    export CSV / XLSX / ZIP actions, share/print buttons.
19. **Documents** — Document library list (originals, extracted text previews),
    import-review outcomes, password prompt state, retention labels.
20. **Tax** — FY selector (Apr–Mar), estimate cards (salary/interest), 80C/80D/NPS
    headroom bars, document checklist (Form 16/26AS), CA export pack action.
21. **Investments** — Holdings table with dated valuations, stale-valuation badges,
    allocation vs target bars, scheme comparison; manual NAV entry fast-path.
22. **Vehicles** — Vehicle cards, linked expenses, renewal reminders with
    linked-bill amounts (no duplicate plans).
23. **Assistant** — Chat thread, context chips, send-review consent card for cloud
    (payload preview), draft transaction/reminder cards with Review/Discard,
    on-device vs cloud labelling, memory controls. (Image `05`.)
24. **Data & settings** — Left sub-nav: Preferences (theme, density, animations,
    reporting period, nav customisation), Security & data (passphrase/passkey/
    recovery key, encrypted ledger + device-library backup/restore with preview,
    backup freshness + verify action, storage meters), Reminders (in-app/system,
    calendar export), Assistant & privacy (consent toggles, AI usage, disconnect).
    Danger zone visually separated (coral outline).

Welcome/Unlock (image `01`), Demo (fictional badge + reset, no import/cloud),
Connect/pairing, and lock screen follow the same shell tokens.

## 8. Motion, accessibility, data rules

- Motion: 150–250ms ease-out for dialogs/drawers; Respect "Reduce animations"
  (crossfade only). No perpetual background animation inside dense views.
- Accessibility: focus-visible rings everywhere, 44px touch targets on mobile,
  text contrast ≥4.5:1, status never by color alone (icon/label included),
  screen-reader labels on icon buttons (already the house pattern).
- Data honesty: every figure shows period + as-of freshness; actual/pending/
  projected visually distinct; missing data renders "—" with reason, never ₹0.
- Privacy: eye toggle blurs amounts (visual only, labelled as such);
  lock-screen/notification text contains no amounts by default.

## 9. Image index

Delivered (HTML mockups in `mockups/`, rendered at 1440×900 — AI image generation
was unavailable: the configured image model bills against an empty OpenCode
balance, so concepts were built as real HTML/CSS for accurate text/layout):

- `01-welcome-unlock-clean.png` — Welcome/Unlock (Clean)
- `02-dashboard-clean.png` — Dashboard, compact net-worth strip (Clean)
- `03-transactions-clean.png` — Transactions + amount-first Quick add
- `04-payment-calendar-clean.png` — Calendar + 14-day coverage / safe-to-spend
- `05-assistant-clean.png` — Assistant chat + draft-review card
- `06-logo-icon-system.png` — Logo variants, palette, all 24 view icons + 24 action icons
- `07-dashboard-editorial.png` — Dashboard (Editorial, compact strip)
- `08-accounts-cards-clean.png` — Accounts, cards, statements, reconciliation ages
- `09-budget-goals-clean.png` — Monthly budget + Goals with what-if slider
- `10-settings-security-clean.png` — Security & data + backup verify/freshness
- `11-mobile-clean-editorial.png` — Mobile pair: Clean dashboard + Editorial home
- `12-motion-welcome.png` — Motion Nation techniques translated to CSS (see §8a)

### 8a. Motion language (from Motion Nation pack, recreated in CSS)

The pack (`Motion Nation Graphics Pack`) ships After Effects/Blender tutorial
projects whose bundled previews are screenshots/photos used as animation footage —
not web-usable assets. The techniques are recreated exactly in CSS transforms:

| Pack project | Technique | Finance Atlas use |
|---|---|---|
| 3D Floating UI Tutorial | Glass cards tilted in 3D space, soft depth shadows, idle float | Welcome stage cards (net worth, next due, goal); Atlas Brief peek cards |
| 3D Product Animation Rotating Icons | Icons orbiting a product in 3D | Orbit chips around the contour globe (₹, card, goal, chart) |
| 3D Map Location Pop Up | Marker drops with label bubble + pulse | "Net worth · 30 Dec" pin on globe; due-date pins on calendar |
| Elegant UI Animation | Slow camera drift/zoom over a composed screen | Welcome entrance (scale 1.06→1, ease-out) |

Rules (per emil-design-eng skill, installed locally): delight only on rare/
first-time surfaces (welcome, empty states, success); dashboard data never
animates for style. Entrances: `scale(.95)+opacity 0` → 1, strong ease-out
`cubic-bezier(0.23,1,0.32,1)`, 30–80ms staggers, `transform`/`opacity` only,
press feedback `scale(.97)` 160ms, `prefers-reduced-motion` ships with every
animation (opacity-only fallback), hover motion gated behind
`@media (hover:hover) and (pointer:fine)`.

Still to render on request (spec'd in §7): Editorial welcome/goals, Bills & EMIs,
Insights & Monthly report, Documents/Receipts/Tax/Vehicles records hub,
Reconciliation pipeline, Daily hub, Salary & transfers, Debt & credit, Cashback,
Investments, 12-month plan.

## 10. Implementation notes (for when this leaves concept)

Tokens map 1:1 to CSS custom properties under the existing `atlas-design.css`
system; Direction B is a `[data-theme=editorial]` attribute, not a fork.
Per-view `next/dynamic` splitting aligns with §7 hero/dense split: editorial
surfaces are cheap to animate; dense views stay static-imported tables.
Icons: replace scattered inline SVGs with the single 24px-grid `Icon` set in
`app/icons.tsx` sourced from §4's table.
