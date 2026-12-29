# Bourse PWA — UI/UX Refinement Spec & Task Plan

Status: **Draft — awaiting owner approval** (do not start implementation until approved)
Version: 1.0 (2026-12-29)
Baseline: `6e2ee86` (`fan-mountain` worktree)
Basis: live dev-server run against TSETMC (709 stocks, live session) plus deterministic fixture runs at 390×844 and 1180×900; measured DOM/CSS values and inspected screenshots.
Baseline screenshots (gitignored): `test-results/review/before/`.

This spec covers targeted UI/UX refinements only. It keeps all product constraints from [`AGENTS.md`](../AGENTS.md) and [`DECISIONS.md`](./DECISIONS.md): static Persian offline PWA, no backend/sync/accounts, local SQLite only, no new runtime dependencies, no framework migration, string-template UI, no DOM/platform globals in `src/ui/**`, no direct state mutation, and no changes to trading rules, storage, network behavior or job semantics.

---

## 1. Goals & Non-Goals

### Goals

1. Fix the header action icon contrast bug caused by CSS cascade order.
2. Make the daily view show actionable content above the fold by consolidating the 7 summary tiles into 4 compact tiles.
3. Raise the typography floor across the app so Persian body copy and labels are readable on phones.
4. Make the manage table legible and efficient on narrow screens, and make desktop row actions horizontal.
5. Replace the misleading «افزودن به واچ‌لیست» action on radar cards that are already in the watchlist with an edit action.
6. Prevent toasts from covering modal/sheet action buttons.
7. Reduce long-page noise: collapsible queue-history help, secondary styling for per-card queue backfill CTA, and quick-jump navigation on the Conditions page.
8. Clarify enabled filter groups in the radar filter sheet and fix the diagnostics copy icon.
9. Establish a repeatable deterministic screenshot-review workflow so every UI change is visually confirmed from real rendered screenshots, not only from DOM assertions.

### Non-Goals

- No visual redesign, palette change, layout re-architecture, or new page.
- No framework migration (no React/Vue/Svelte/Tailwind) and no new runtime or dev dependencies.
- No changes to domain logic, rules, filters, settings, DB schema, repository, API, worker, jobs, backup format, or SW policy.
- No new end-user features (no daily filters, new sorting, new rules, etc.).
- No copy rewrite beyond labels/affordances explicitly required by a task.
- No pixel-perfect snapshot testing or committing binary screenshots.

---

## 2. Baseline Evidence (measured)

| ID | Finding | Measured evidence | Relevant files |
|---|---|---|---|
| H1 | Header action icons are nearly invisible | `.header-btn` (`main.css:319`) sets white color/background/border, but later `.icon-btn` (`main.css:619`) overrides all three with `color: var(--ink)`, transparent background and transparent border. Live computed style: `color: rgb(16, 42, 51)`, `background: rgba(0, 0, 0, 0)`. Screenshot: `el-header.png`, `live-initial.png`. | `src/styles/main.css` |
| D1 | Daily view opens on summary tiles, not actionable content | At 390×844: header 170px, bottom nav 69px, usable 605px. Summary grid is 331px tall (7 tiles / 4 rows), starting at y=253; first alert block top y≈597; first stock card top y≈1363. Screenshots: `mobile-daily-viewport.png`, `el-summary.png`. | `src/ui/dailyView.js`, `src/styles/main.css` |
| T1 | User-facing text is too small, especially Persian | On daily view at 390px: 66 text nodes at 10px, 46 at 10.5px, 40 at 9.5px, plus 9px/8.5px nodes. Radar metric labels are 9.3px; queue help is 10px; manage table headers 10px and cells 10.5–11px. Screenshots: `el-stock-card.png`, `el-radar-card.png`, `el-queue-help.png`. | `src/styles/main.css` |
| M1 | Manage table is cramped on mobile and inefficient on desktop | At 390px table width is 364px; header cells are 69px wide while «قیمت هدف خرید» needs 73px and «قیمت هدف فروش» needs 79px (`white-space: nowrap` causes clipping/collision). Row height is 109px because edit/delete buttons stack vertically; buttons still stack on desktop. Screenshots: `el-manage-table.png`, `desktop-manage.png`. | `src/ui/manageView.js`, `src/styles/main.css` |
| R1 | Radar shows a contradictory action for watched stocks | Cards show the «در واچ‌لیست» badge but still render «افزودن به واچ‌لیست» (`radarView.js:101`). Clicking opens the edit form with an extra «از قبل در واچ‌لیست است» toast (`actions.js:181-184`). Screenshot: `desktop-radar.png`, `el-radar-card.png`. | `src/ui/radarView.js`, `src/app/actions.js` |
| O1 | Toasts cover modal/sheet primary actions | `body.overlay-open .toast-root` sets `z-index: 300` and `bottom: 24px`; measured modal actions top is 779px with height 65px on an 844px viewport. A visible toast covers «ذخیرهٔ سهم» / «اعمال». Screenshots: `mobile-edit-modal.png`, `mobile-filter-sheet.png`. | `src/styles/main.css` |
| L1 | Long dense help text and long Conditions page | Queue-history help is a ~200-word paragraph at 10px. Conditions page height at 390px is 3188px (settings panel 996px, rules panel 1657px). Queue backfill button is filled `var(--accent)` inside every applicable stock card. Screenshot: `el-queue-help.png`. | `src/ui/dailyView.js`, `src/ui/conditionsView.js`, `src/styles/main.css` |
| P1 | Minor state/icon clarity | Filter sheet active group uses `#f5fcfb` vs inactive `#fbfdfd` (barely distinguishable). Diagnostics copy button always shows a check icon (`overlays.js:176`) before anything is copied. Screenshot: `el-filter-sheet.png`, `el-diagnostics.png`/`e2e-open-diagnostics.png`. | `src/ui/overlays.js`, `src/utils/html.js`, `src/styles/main.css` |

Automated baseline check: deterministic `open-market` scenario passes 9 checks; accessibility scenario enforces zero serious/critical axe violations and 44px touch targets at 390px and 360px; 360px horizontal-overflow checks pass. Any implementation must keep these green.

---

## 3. Mandatory Visual Confirmation Protocol (all tasks)

The reviewer and implementer **must inspect real rendered screenshots** to confirm every UI change; DOM assertions, unit tests and computed-style checks are necessary but not sufficient.

1. **Deterministic capture only for acceptance.** Use fixture-driven E2E (`VITE_E2E_HOOKS=1` build + preview + system Chrome) with fixed clock and `tests/e2e/fixtures/`; no live TSETMC data for before/after comparison. Live data may be used only as a sanity check.
2. **Standard states and viewports.**
   - Populated mobile: 390×844 (primary) with 4 watchlist stocks: فولاد (buy/sale targets, note, custom P/E 10% expensive), فملی (targets), خساپا (sell queue), خودرو (no targets).
   - Desktop: 1180×900.
   - Overflow/touch/axe: 360×780 through existing `accessibility` scenario.
   - Empty watchlist and offline notice must remain visually sane after global CSS changes.
   - Overlays (add/edit modal, filter sheet, diagnostics) must be captured **after entry animations settle** (wait ≥300ms or disable transitions only for capture).
3. **Before → After for every task.**
   - Baseline screenshots already exist in `test-results/review/before/`.
   - Run the screenshot scenario/capture before editing if an affected state is missing.
   - After implementing, capture the same state/viewport/name into `test-results/review/after/` (or via the committed `ui-refinement` scenario output) and **open and inspect the actual PNGs** with the image viewer/read tool.
   - Compare visually against the Before image and the task's Visual confirmation checklist.
4. **Visual checks are blocking.** Do not mark a task complete if a screenshot shows clipping, overlap, horizontal overflow, unreadable text, invisible controls, misalignment, regressed empty/offline states, or missing overlay states. Fix and re-capture.
5. **Evidence in the task report.** Each task report lists the screenshot paths inspected (viewport, state) and what was visually confirmed. "Tests passed" without screenshot inspection is not acceptance.
6. **Final acceptance pass.** Inspect the complete after set as a whole at 390 and 1180 before requesting final review/commit: daily, manage, radar, conditions, add/edit modal, filter sheet, diagnostics, and toast-over-modal state.
7. Screenshots are gitignored (`test-results/`); do not commit PNGs. Committed scenario code and assertions are the durable regression guard; screenshots are the visual proof for each change.

---

## 4. Design Decisions

- **D1 — Daily summary becomes 4 tiles (2×2 mobile, 4 columns desktop):**
  1. «سهم‌ها» — total watchlist count, with inline «مثبت / منفی» split (and unavailable warning when present).
  2. «صف خرید / صف فروش» — buy/sell queue split (existing `splitSummaryValue`).
  3. «هشدارها / اخطارها» — warning and alert counts split; use alert/warning tone when non-zero.
  4. «نزدیک به هدف فروش / خرید» — near-sale and near-buy counts split.
  All count semantics stay identical to the current 7 tiles; only presentation changes.
- **D2 — Typography floor:** no visible user-facing text below **11px**; body/copy text (messages, descriptions, hints, notes, help text, modal copy, settings descriptions, rule descriptions, alerts messages, storage note) at least **12px**; primary values and table body at least **12px**; buttons/interactive labels at least **12px**; keep 16px inputs on mobile. Reclaim vertical space by trimming redundant helper text/padding, not by shrinking type. Preserve line-height comfort for Persian.
- **D3 — Manage table:** keep the semantic `<table>` and its 5 `<th>`/`<td>` cells (existing E2E selectors depend on them). Add cell labels (`data-label` or equivalent) in `manageView.js`; at `max-width: 600px` transform rows into stacked cards with `thead` visually hidden; edit/delete buttons side-by-side. On desktop keep tabular layout and make `.row-actions` horizontal.
- **D4 — Radar watched action:** when `inWatchlist` is true, show «ویرایش در واچ‌لیست» with the edit icon; clicking opens the edit form directly without the redundant info toast. Unwatched cards keep «افزودن به واچ‌لیست» and the existing add flow.
- **D5 — Conditions navigation:** use native in-page anchors (no new state, no JS routing): a compact sticky jump bar «آستانه‌ها» / «قواعد گزارش» linking to section ids; all panels stay in the DOM and visible.
- **D6 — Constraints:** only CSS and string templates; no DOM in `src/ui/**`; any action changes stay in `src/app/actions.js` and use existing store APIs; no new runtime deps; no rule/filter/setting changes.

---

## 5. Task Board

Legend: size S/M; status `[ ]` pending. Every task's Definition of Done includes: implementation + relevant tests/docs + `npm run check` + affected E2E scenario (and `npm run test:e2e` for global CSS/UI changes) + screenshot inspection per §3.

| Task | Title | Size | Depends on | Status |
|---|---|---|---|---|
| U0 | Deterministic UI screenshot review scenario | M | — | [ ] |
| U1 | Header action icon contrast fix | S | U0 | [ ] |
| U2 | Daily summary consolidation for above-the-fold alerts | M | U0 | [ ] |
| U3 | Typography floor across views and overlays | M | U2, U4 (avoid CSS churn) | [ ] |
| U4 | Manage responsive rows + desktop row actions | M | U0 | [ ] |
| U5 | Radar watched-stock edit action | S | U0 | [ ] |
| U6 | Overlay toast clearance | S | U0 | [ ] |
| U7 | Collapsible queue help + backfill CTA hierarchy | S | U0, U3 | [ ] |
| U8 | Conditions quick-jump navigation | S | U0 | [ ] |
| U9 | Filter sheet active state + diagnostics copy icon | S | U0, U3 | [ ] |

Suggested execution waves (one owner for `src/styles/main.css` per wave to avoid CSS conflicts):
- Wave 0: U0 (screenshot scenario + baseline capture script).
- Wave 1 (small independent fixes): U1, U5, U6, U8.
- Wave 2 (daily/manage): U2, U4, U7.
- Wave 3 (global/cross-view): U3, U9.
- Wave 4: final full verification + visual acceptance pass (§3.6).

---

## 6. Detailed Tasks

### U0 — Deterministic UI screenshot review scenario — M
- **Depends:** none.
- **Files:** new `tests/e2e/scenarios/ui-refinement.mjs`; optionally small shared setup helper within the scenario file; `docs/DEVELOPMENT.md` scenario list mention.
- **Changes:**
  - Add a deterministic scenario using fixtures with open market and populated watchlist (the 4 stocks in §3.2) seeded through the UI (same flow as `open-market.mjs`), waiting for watchlist/jobs idle and toasts cleared.
  - Capture settled screenshots for daily (full page + viewport), radar, manage, conditions, add/edit modal, filter sheet, diagnostics modal, and the toast-while-overlay state at 390×844; resize/capture daily, manage, radar, conditions at 1180×900.
  - Include geometry/style guardrails used by other tasks (header button computed color/background; summary tile count/height and first-alert position; visible text nodes below 11px; manage header overflow and row action layout; radar watched button label; conditions jump link behavior; toast/action-bar intersection; collapsed queue-help height). Keep assertions deterministic/tolerant (ranges, not pixel-perfect).
  - Do not rely on `Date.now()`/`Math.random()`; use the existing clock helper pattern.
- **Acceptance criteria (AC):**
  1. `SCENARIO=ui-refinement node scripts/e2e.mjs` (or `npm run test:e2e` with filter) passes and produces all named screenshots under `test-results/`.
  2. Scenario fails on the current baseline for the known defects it is meant to guard (or at least exposes them in report) — document baseline failures for U1/U2/U4/U5/U6 if assertions are enabled incrementally; tasks may add their assertion when implementing.
  3. Existing scenarios remain unaffected.
- **Visual confirmation:** inspect the generated baseline captures; confirm they match the states in §3.2 (all 4 watchlist cards present, overlays settled, no transient toasts except the dedicated toast-overlay shot). Save/copy the before set into `test-results/review/before/`.
- **Verify:** `npm run lint`, `npm run typecheck`, `npm run test:e2e` (at least new + open-market + accessibility scenarios).

### U1 — Header action icon contrast fix — S
- **Depends:** U0.
- **Files:** `src/styles/main.css` (header/icon button rules); `tests/e2e/scenarios/ui-refinement.mjs` assertion.
- **Problem:** `.icon-btn` later in the stylesheet overrides `.header-btn` color/background/border (evidence H1).
- **Changes:** Ensure `.app-header .header-btn` (or equivalent scoped selector) keeps white icons, translucent white background, and subtle border while leaving other `.icon-btn` uses (stock edit/delete, modal close) unchanged. Preserve hover/active feedback and 44px touch target.
- **AC:**
  1. Computed color of `.header-btn` is white (`rgb(255, 255, 255)` or token equivalent) against the dark header; icon-to-background contrast ≥ 3:1 (WCAG non-text).
  2. Both diagnostics (wifi) and refresh icons are clearly visible in the header on 390px and 1180px screenshots; refresh still spins when loading.
  3. Other `.icon-btn` elements (edit/delete, modal close) keep their existing appearance; axe and 44px target checks pass.
- **Visual confirmation:** compare `el-header.png` / `live-initial.png` before with new header screenshots at 390 and 1180; verify both icons visibly white and chip backgrounds visible. Inspect the header after scrolling/loading state if feasible.
- **Verify:** `npm run lint`, `npm run typecheck`, `npm test`, `SCENARIO=ui-refinement` + `SCENARIO=accessibility`.

### U2 — Daily summary consolidation for above-the-fold alerts — M
- **Depends:** U0.
- **Files:** `src/ui/dailyView.js` (`renderSummary`), `src/styles/main.css` (`.summary-grid`, `.summary-tile`, related), `tests/e2e/scenarios/open-market.mjs` (tile count expectation), `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:** Consolidate the 7 summary tiles into 4 as defined in D1; keep all counts and tone cues; remove redundant sub-labels that only repeat «در محدوده آستانه» / threshold text. Ensure tile content wraps cleanly at 360px.
- **AC:**
  1. All 9 counts remain represented (total, positive, negative, buy/sell queues, warnings, alerts, near-sale, near-buy) with unchanged semantics.
  2. At 390×844 populated state: summary grid height ≤ 190px (baseline 331px), first alert/important section top ≤ 430px (baseline 597px), and the first important alert card or its header is clearly visible above the bottom nav without scrolling. Empty state and desktop 4-column row look balanced.
  3. No horizontal overflow at 360px; `.summary-grid .summary-tile` count updated to 4 in `open-market.mjs`; accessibility/axe passes.
- **Visual confirmation:** inspect new `ui-daily-390` viewport + full-page and desktop daily screenshots; verify summary is compact, all 4 tiles align in a 2×2 grid, alerts are visible on first screen, text does not clip, and the 7 old tiles are not partially duplicated.
- **Verify:** `npm run test:e2e` (open-market, ui-refinement, accessibility).

### U3 — Typography floor across views and overlays — M
- **Depends:** U2, U4 (so layout changes settle first).
- **Files:** `src/styles/main.css` (type sizes/line heights across views, cards, tables, overlays, nav, toasts), labels in `src/ui/**` only if text wrapping needs shortening; `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:** Apply D2: raise all visible user-facing text to ≥11px; raise body/copy/hints/descriptions/notes/messages/table body/buttons/interactive labels to ≥12px; bottom nav labels ≥11px; radar metric labels ≥11px; keep 16px inputs on mobile. Adjust padding/line-height and trim redundant helper lines so cards do not balloon; ensure Persian wraps gracefully.
- **AC:**
  1. At 390px and 360px, automated DOM audit finds **0** visible user-visible text nodes with computed font-size <11px across daily, radar, manage, conditions, add/edit modal, filter sheet, diagnostics (excluding visually-hidden/sr-only content).
  2. Key body-copy selectors (alert messages, rule descriptions, setting descriptions, modal hints/notes, storage/queue help, notices) compute to ≥12px; interactive button labels ≥12px; table cells ≥12px, table headers ≥11px; radar metric labels ≥11px.
  3. No clipping/overlap or horizontal overflow at 360px; axe serious/critical remains zero; 44px touch targets remain; visual density still acceptable (no cards overflowing or awkward single-character wraps).
- **Visual confirmation:** inspect before/after screenshots of daily (stock card, alert card, summary), radar card, manage table, conditions (setting row, rule card), add modal, filter sheet, diagnostics at 390 and 360. Confirm readability improvement and no clipping/overflow. Specifically check Persian digits/Latin P/E labels and lines that previously fit exactly.
- **Verify:** `npm run test:e2e`; `npm run size`.

### U4 — Manage responsive rows + desktop row actions — M
- **Depends:** U0.
- **Files:** `src/ui/manageView.js`, `src/styles/main.css` (`.manage-table*`, `.row-actions`), `tests/e2e/scenarios/ui-refinement.mjs`; keep `open-market.mjs` selectors valid.
- **Changes:** Per D3: add cell labels in template; under 600px render each row as a compact card-like block (symbol/note and edit/delete side-by-side on top, buy/sell targets in a two-column grid with labels below); visually hide `thead` on mobile; desktop keeps table with `.row-actions` horizontal.
- **AC:**
  1. At 390px and 360px no header/cell text overflows its box (`scrollWidth <= clientWidth` for table header cells) and no horizontal scrolling of the page or table.
  2. All table rows present as cards with visible labels for «قیمت هدف خرید»، «قیمت هدف فروش»، «توضیحات»، «عملیات»; edit and delete buttons are side-by-side in the same row, each ≥44×44px; note text is readable (≥12px per U3) and long notes wrap without breaking layout.
  3. Desktop 1180px: table still shows 5 columns, actions side-by-side (row height ≤ ~76px; baseline stacked 109px mobile/desktop issue fixed), first row aligns cleanly.
  4. DOM keeps 5 `<th>` and 5 `<td>` per row; `open-market.mjs` header/cell assertions still pass; axe and 44px targets pass; delete/edit flows still work.
- **Visual confirmation:** inspect manage screenshots at 390, 360 and 1180 before/after; verify no collided headers, actions horizontal, labels readable, long note wraps cleanly, desktop table compact. Also inspect empty manage state unchanged.
- **Verify:** `npm run test:e2e` (open-market, offline, accessibility, ui-refinement).

### U5 — Radar watched-stock edit action — S
- **Depends:** U0.
- **Files:** `src/ui/radarView.js`, `src/app/actions.js` (only if adding/using a direct edit path), `tests/actions.test.js`, `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:** Per D4: when `inWatchlist`, render «ویرایش در واچ‌لیست» with edit icon; clicking opens edit form with existing values directly (no redundant «از قبل در واچ‌لیست است» info toast). Unwatched behavior stays «افزودن به واچ‌لیست» → add form.
- **AC:**
  1. Watched cards show the «در واچ‌لیست» badge plus «ویرایش در واچ‌لیست» (not add); unwatched cards still show add; no card shows both add and edit labels.
  2. Clicking edit on a watched card opens the stock form in edit mode pre-filled with saved buy/sale/note/P/E, and does not show the duplicate-symbol toast.
  3. Add-from-radar on an unwatched symbol opens add mode with symbol prefilled; unit tests in `tests/actions.test.js` cover both paths; action coverage threshold remains satisfied.
  4. Axe zero serious/critical; 44px targets; no layout overflow at 360px.
- **Visual confirmation:** inspect radar screenshots before/after with mixed watchlist states (فولاد/فملی watched, others not); verify edit label/icon and add label on appropriate cards; inspect opened edit modal after clicking the watched-card edit button.
- **Verify:** `npm run check`, `SCENARIO=ui-refinement` + radar-related existing scenario (`open-market`).

### U6 — Overlay toast clearance — S
- **Depends:** U0.
- **Files:** `src/styles/main.css` (`.toast-root`, `body.overlay-open .toast-root`, responsive breakpoints), `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:** Reposition toast while an overlay is open so it does not cover `.modal-actions`/`.sheet-actions` or modal close button at 390px or 1180px (e.g., above the bottom action bar on mobile bottom sheets; top placement on centered desktop overlays). Keep z-index above overlay and toast styling unchanged.
- **AC:**
  1. With a modal or filter sheet open and a toast visible, computed bounding rects of `.toast` and `.modal-actions`/`.sheet-actions` do not intersect (area 0) at 390 and 1180; toast does not cover the close button.
  2. Toast remains fully visible, readable, and above overlay; closes/dismisses per existing behavior.
  3. No regression to normal (no-overlay) toast position above bottom nav; axe/touch targets pass.
- **Visual confirmation:** capture fresh screenshots of: diagnostics modal + copy toast, edit modal + saved toast (immediate reopen scenario), filter sheet + toast; inspect before (`mobile-edit-modal.png`, `mobile-filter-sheet.png`) vs after; verify action buttons are unobstructed.
- **Verify:** `SCENARIO=ui-refinement` + `SCENARIO=accessibility`.

### U7 — Collapsible queue help + backfill CTA hierarchy — S
- **Depends:** U0, U3.
- **Files:** `src/ui/dailyView.js`, `src/styles/main.css` (`.queue-history-help`, `.queue-history-help summary`, `.queue-backfill-btn`), `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:**
  - Convert `.queue-history-help` into native `<details>`/`<summary>` («تاریخچهٔ صف چیست؟» + info icon), collapsed by default, body keeps the existing explanation copy; summary is a 44px touch target with focus-visible and chevron/affordance.
  - Restyle `.queue-backfill-btn` to secondary/outline or soft accent style (not filled primary) while preserving the action, label, warning copy, and 44px target; ensure it no longer visually competes with page primary buttons.
- **AC:**
  1. Queue help is collapsed by default; expanded content is fully readable at ≥12px; opening/closing works with mouse, touch, keyboard (Enter/Space), and is announced by screen readers; document height on populated daily view decreases measurably (target ≥120px reduction from collapsed help before considering U3 growth).
  2. Backfill button retains `data-action="start-queue-backfill"`, 44px height, and visible label; style is secondary relative to primary page actions; queue-backfill flow/E2E still works.
  3. No overflow at 360px; axe passes.
- **Visual confirmation:** inspect daily screenshots before/after, including collapsed and expanded queue help states, and a stock card with the backfill button (e.g., no queue history) at 390 and desktop; confirm hierarchy and readability.
- **Verify:** `npm run check`, `SCENARIO=ui-refinement`, `SCENARIO=queue-backfill`, `SCENARIO=accessibility`.

### U8 — Conditions quick-jump navigation — S
- **Depends:** U0.
- **Files:** `src/ui/conditionsView.js`, `src/styles/main.css`, `tests/e2e/scenarios/ui-refinement.mjs`; possibly `docs/DEVELOPMENT.md` if mention needed.
- **Changes:** Per D5: add ids `conditions-thresholds` and `conditions-rules` to the two panels and a compact sticky in-page jump bar with anchor links «آستانه‌ها» and «قواعد گزارش» including `scroll-margin-top` to avoid overlap. No state or routing changes.
- **AC:**
  1. Jump bar is visible at top of conditions view, sticks during scroll, and measures ≤56px tall; links are keyboard-focusable with ≥44px touch targets.
  2. Clicking «قواعد گزارش» lands the rules panel within the viewport top area (e.g., panel top between 0 and ~140px) regardless of scroll position; «آستانه‌ها» returns to settings panel; native hash/anchor works without JS state.
  3. Both panels remain in DOM/visible; existing `open-market` conditions assertions (11 settings, 12 rules/switches, no textarea, forbidden copy) still pass; axe and 360px overflow checks pass.
- **Visual confirmation:** inspect conditions top + scrolled-to-rules screenshots at 390 and 1180; verify jump bar doesn't overlap content/headings, looks consistent with design, and target sections land visibly.
- **Verify:** `npm run check`, `SCENARIO=ui-refinement`, `SCENARIO=open-market`, `SCENARIO=accessibility`.

### U9 — Filter sheet active state + diagnostics copy icon — S
- **Depends:** U0, U3.
- **Files:** `src/ui/overlays.js`, `src/utils/html.js` (add minimal `copy` icon if needed), `src/styles/main.css` (`.filter-group*`), `tests/e2e/scenarios/ui-refinement.mjs`.
- **Changes:**
  - Make active `.filter-group.filter-enabled` unmistakable (accent border/background and a small «فعال» tag rendered via template/CSS while inactive groups are visibly neutral), without disabling or blocking editing of fields or causing contrast failures.
  - Use a copy glyph instead of the check icon in the default diagnostics copy button (`overlays.js:176`), keeping label «کپی متن تشخیص» and existing copy/toast behavior. If copied-state feedback is added, keep it simple and accessible; default should not show a check.
- **AC:**
  1. In filter sheet, enabled group(s) contrast clearly with disabled groups in screenshot and computed styles; toggling checkbox updates active styling; all fields remain usable; axe contrast/targets pass; no layout shift/overflow at 390/360.
  2. Diagnostics copy button default icon is a copy glyph (add `copy` icon to `icons` map in `utils/html.js` if missing); copy still succeeds and clipboard/toast behavior unchanged; `open-market` diagnostics assertions pass.
- **Visual confirmation:** inspect filter sheet screenshots with several groups disabled and one enabled (before `el-filter-sheet.png` vs after) and diagnostics modal screenshot; verify active group is immediately distinguishable and copy icon/button looks correct.
- **Verify:** `npm run check`, `SCENARIO=ui-refinement`, `SCENARIO=open-market`, `SCENARIO=accessibility`.

---

## 7. Final Verification Gate (after all tasks)

1. `npm ci` then run:
   - `npm run check` (lint + format:check + typecheck + test + check:exports)
   - `npm run test:coverage` (thresholds unchanged)
   - `npm run build` then verify production `dist/` contains no `__bourseTest`/`__bourseApp` strings and license files exist
   - `npm run test:e2e` (all scenarios including `ui-refinement` and `accessibility`)
   - `npm run size` (JS gzip ≤180KB; CSS gzip ≤45KB)
2. Capture final screenshot set (390×844 and 1180×900; plus 360×780 overflow checks) and **inspect every PNG** per §3; verify all task-specific visual checklists.
3. Confirm no changes outside allowed UI/test/docs files; no new dependencies; no state/DB/API/rule/job changes; `git status` shows only intended files.
4. Report: tasks completed, files changed, tests/gates run with results, screenshot paths inspected and observations, residual risks.
