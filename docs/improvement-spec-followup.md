# Bourse PWA — Follow-up Improvement Spec (Audit Remediation)

Status: **Ready for implementation**
Version: 1.0 (2026-12-28)
Baseline: `master` @ `36a3bc4` (post-original-spec)
Audit basis: independent review of `docs/improvement-spec.md` implementation, including re-running all gates.

This spec fixes the gaps found by the post-implementation audit. It does **not** add product features, change trading rules, change user-facing Persian copy, or redesign the UI. All product constraints from the original spec remain: static PWA, no backend, no sync/Push/Telegram/Excel, no public CORS proxy, local SQLite only, no `localStorage`/`sessionStorage` for app data, no framework migration, no new runtime dependencies.

---

## 1. Goals & Non-Goals

### Goals

1. **Make architecture rules actually enforced** — especially the ban on DOM/platform globals in pure and UI layers; remove the existing violation.
2. **Make the store the real state write gateway** — eliminate direct top-level state assignments in `src/app/**` and `src/app.js`.
3. **Finish the job-runner migration** — add `jobConfig`, use `createJobRunner` for catalog/watchlist/sector/volume jobs and session job scheduling, and integrate `renderScheduler` into `view.js`.
4. **Align contracts, DI docs and typedefs** with the real implementation.
5. **Expand typechecking** to the Phase 3 application modules that are currently excluded.
6. **Close unit-test coverage gaps** in `actions.js`, `view.js`, and weakly covered services; add an automated unused-export check.
7. **Fix minor bugs and hygiene issues** — tab coordinator `previous` snapshot bug and bfcache handling, smoke Chrome path, CI ordering, stale docs.

### Non-Goals

- No new end-user features or visual redesign.
- No framework migration and no TypeScript rewrite of every file; no forced `strict: true` migration.
- No new runtime dependencies. New dev dependencies are only allowed with explicit owner approval (prefer zero new deps).
- No changes to trading rules, session resolution semantics, UI copy, or E2E assertions unless a task explicitly requires updating a test helper for a changed internal API.
- Do not move the E2E fixtures directory. `tests/e2e/fixtures/` is the accepted location; document that deviation instead of relocating files.
- Do not inject DOM/network/clock into every service; keep `startApp` DI contract truthful and minimally extensible.

---

## 2. Baseline Verification (must stay green)

All commands below passed at baseline:

```bash
npm run check            # lint + format:check + typecheck + vitest (35 files / 270 tests)
npm run test:coverage    # 74.52% lines, 71.47% statements, 62.61% branches, 76.60% functions
npm run build            # vite build + dist/sw.js, no __bourseTest/__bourseApp in dist
npm run test:e2e         # 12 scenarios / 31 checks pass
npm run size             # JS gzip 93.6 KB / 180 KB; CSS 9.2 KB / 45 KB
```

Required gates for every task: `npm run lint`, `npm run typecheck`, `npm test`; if runtime/UI behavior is touched also `npm run test:e2e`. Final verification adds `format:check`, `test:coverage`, `build`, production-hook grep, license check, `size`, and the new export check.

Production build check:

```bash
# after npm run build
grep -r "__bourseTest\|__bourseApp" dist   # must have no matches
test -f dist/licenses/OFL-Vazirmatn.txt
test -f dist/licenses/wa-sqlite-MIT.txt
```

---

## 3. Audit Findings → Task Map

| ID | Finding (evidence) | Task(s) |
|---|---|---|
| A1 | DOM boundary not enforced: ESLint probe with `document` in `src/domain/probe.js` and `src/ui/probe.js` produced no error because browser globals merge into layer overrides (`eslint.config.js:97-125`); `src/ui/manageView.js:11-13` uses `navigator` | F1.1, F1.2, F8.1 |
| A2 | Store writes unused: `store.setState`/`subscribe` are never called in `src/`; 195 direct top-level `state.x =` assignments across `src/app/**` and `src/app.js`; nested `Map.set` mutations in services | F2.1–F2.7, F6.2 |
| A3 | `jobRunner.js` only used by `maintenanceService.js`; `catalogService.js:119-136` and `watchlistService.js:109-115` use ad-hoc `BackoffUntil`/`Date.now()`; `jobConfig.js` missing; `renderScheduler.js` unused (duplicate rAF logic in `view.js:102-119`) | F3.1–F3.5 |
| A4 | `contracts.js:34-36` documents DI (`api, now, window, document, navigator`) and tab coordinator methods (`release, role, state`) that do not exist; `WatchlistRow` typedef in `src/types.js:6` has wrong fields | F4.1–F4.3 |
| A5 | `tsconfig.json:51-57` excludes `src/app.js`, `src/main.js`, `src/app/actions.js`, `src/app/view.js`, `contracts.js`; T4.1 required new Phase 3 modules to typecheck | F5.1 |
| A6 | Coverage weak: `actions.js` 0.81% lines, `view.js` 16.53%, `queueService.js` 65.38%, `marketService.js` 64.23%, `watchlistService.js` 68.87%; no direct action-handler unit tests | F6.1, F6.2 |
| A7 | Unused exports remain (`APP_EVENTS` in `src/types.js:61`, `SERVICE_NAMES` in `src/app/contracts.js:31`); no unused-export check added for T1.2 AC | F6.3 |
| A8 | `src/app/tabCoordinator.js:55-57` sets `lastSnapshot = next` before invoking `onRoleChange(next, lastSnapshot, reason)`, so `previous` always equals current; no `pageshow` re-acquire after `pagehide` | F7.1 |
| A9 | `scripts/smoke.mjs:5` hardcodes `C:\Program Files\Google\Chrome\Application\chrome.exe`; CI runs `npm run size` after E2E, measuring the E2E-hook build | F7.2, F7.3 |
| A10 | AGENTS/README overstate enforcement (`قواعد معماری (اعمال‌شده با ESLint)` includes DOM rule that is not enforced); fixtures live in `tests/e2e/fixtures` vs original spec `tests/fixtures` | F6.4, F8.1 |

---

## 4. Execution Order, Ownership & Subagent Waves

One owner per file. Shared files (`eslint.config.js`, `tools/eslint-plugin-local.mjs`, `src/app/store.js`, `src/app/container.js`, `tsconfig.json`, `package.json`, `README.md`, `AGENTS.md`, `.github/workflows/ci.yml`) have one assigned owner per wave. Subagents must not edit outside their allowed paths. New tests are parallel-safe. Sequential edits in `src/app/container.js` and `src/app.js` belong to the coordinator.

```text
F1 Boundary enforcement (F1.1, F1.2)
   └─► F2.1 store API + mutation lint rule ─► F2.2 container/store wiring
                                                    ├─► F2.3 app/core/recompute/errorReporting
                                                    ├─► F2.4 view/actions
                                                    ├─► F2.5 session/market (+ session job config)
                                                    ├─► F2.6 queue
                                                    └─► F3.1 jobRunner/jobConfig
                                                              ├─► F3.2 catalog/watchlist (+ store)
                                                              └─► F3.3 sector/volume (+ store)
F3.4 renderScheduler integration (after F2.2, F2.4)
F4 contracts/DI/types (after F1, parallel with F2/F3; final doc pass after F3)
F7.1 tabCoordinator (parallel after F1)
F7.2 smoke path / F7.3 CI order (parallel; CI owner waits for new script names)
F5 typecheck expansion (after F2, F3, F4)
F6 tests/coverage/exports check (F6.1/F6.2 after F2+F3; F6.3 parallel; F6.4 any time)
F8 docs + final audits (last)
```

Suggested waves:

| Wave | Parallel tasks | Coordinator |
|---|---|---|
| W0 | F1.1, F1.2, F7.1, F7.2, F4.1/F4.2/F4.3 | Review/merge; confirm lint probe fails as expected |
| W1 | F2.1, F3.1, F6.3, F6.4 | F2.2 wiring; review lint/store contract |
| W2 | F2.3, F2.4, F2.5, F2.6, F3.2, F3.3, F3.4, F5.1 (after F4) | Integrate container imports; run `check` + E2E per merge |
| W3 | F6.1, F6.2, F7.3, F8.1 | Final gates; independent review subagents |

Each task report must include: files changed, tests added/run, gates run, residual risks. If a contract must change, report it instead of changing shared files unilaterally.

---

## 5. Detailed Tasks

### Phase F1 — Architecture Boundary Enforcement

#### F1.1 Enforce DOM/platform global ban in pure and UI layers — M
- **Depends:** none.
- **Files:** `eslint.config.js`, `tools/eslint-plugin-local.mjs` (only if required), `tests/lintBoundaries.test.js`, `AGENTS.md` (note only; full docs in F8.1).
- **Problem:** Flat-config globals merge, so restricting `languageOptions.globals` does not remove browser globals. Pure and UI modules can reference `document`/`window`/`navigator` without lint errors.
- **Changes:**
  - Define one shared list of blocked platform globals, at minimum: `window`, `document`, `navigator`, `location`, `history`, `localStorage`, `sessionStorage`, `indexedDB`, `caches`, `requestAnimationFrame`, `cancelAnimationFrame`, `HTMLElement`, `Element`, `Node`, `Event`, `CustomEvent`, `Worker`, `BroadcastChannel`, `XMLHttpRequest`, `WebSocket`, `FileReader`, `Blob`, `URL`, `URLSearchParams`, `fetch`, `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `performance`, `serviceWorker`.
  - Apply to: `src/domain/**/*.js`, `src/utils/**/*.js`, `src/conditions/registry.js`, `src/conditions/engine.js`, `src/ui/**/*.js`. Do **not** apply to `src/app/**` or `src/main.js`.
  - Use ESLint `no-restricted-globals` with clear messages per layer, or add a local rule if `no-restricted-globals` does not report `typeof document` / shadowed cases. Verify with a real ESLint stdin/filesystem probe, not only unit mocking.
  - Make sure allowed primitives remain: `Intl`, `Date`, `Math`, `JSON`, `Map`, `Set`, `console` (where existing lint allows).
- **AC:**
  - `npx eslint --stdin --stdin-filename src/domain/probe.js` with `export const x = document.body;` fails with the layer rule.
  - Same for `typeof window`, `navigator.userAgent` in `src/domain`, `src/utils`, `src/conditions`, `src/ui`.
  - `src/api.js` may still use `fetch` and `navigator` (network layer exception).
  - `tests/lintBoundaries.test.js` includes at least one positive violation per layer (domain document, utils window, conditions navigator, UI document) and asserts rule id/message; existing boundary tests remain green.
  - `npm run lint` passes after F1.2 fixes the existing UI violation.
- **Verification:** `npm run lint`, `npm test -- tests/lintBoundaries.test.js`.

#### F1.2 Remove `navigator` usage from UI (`manageView`) — S
- **Depends:** none (can run parallel with F1.1; merge before lint gate).
- **Files:** `src/ui/manageView.js`, new `src/app/platform.js` (or helper in `src/app/core.js`), `src/app/initialState.js` or `src/app.js`, `src/types.js` (if adding `isIOS` JSDoc), `tests/ui.test.js` (or new `tests/platform.test.js`), `src/app/container.js` only if needed.
- **Changes:**
  - Add `detectIOS(navigatorRef = globalThis.navigator)` in `src/app/platform.js` (app layer, allowed to access navigator) with the exact current logic: `/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)`; handle missing navigator → false.
  - Compute `isIOS` once and store on state (`state.isIOS`), e.g. `createInitialState({ isIOS = false } = {})` and in `src/app.js` pass `{ isIOS: detectIOS() }`; tests/harness can inject. Keep default deterministic false in Node tests.
  - `renderManageView(state)` reads only `state.isIOS`; remove `isIOSDevice()` and all `navigator` references from `src/ui/manageView.js`.
- **AC:**
  - `git grep -n "navigator" src/ui` returns nothing.
  - Unit tests cover: iPhone UA true, iPad UA true, MacIntel + maxTouchPoints > 1 true, desktop Chrome false, undefined navigator false.
  - `renderManageView` with `isIOS: true` includes the iOS storage note; with false it does not.
  - No user-facing copy changes.
- **Verification:** `npm run lint`, `npm test -- tests/ui.test.js tests/platform.test.js`, `npm run test:e2e` (manage view + accessibility scenarios).

---

### Phase F2 — Store as the State Write Gateway

#### F2.1 Store API + direct-mutation lint rule — M
- **Depends:** F1.1.
- **Files:** `src/app/store.js`, `tools/eslint-plugin-local.mjs`, `eslint.config.js`, `tests/store.test.js`, `tests/lintBoundaries.test.js`.
- **Design (recommended explicit API):**
  - Keep the single stable state object (`getState()` returns same reference).
  - `setState(patchOrUpdater)`: compute patch, shallow-compare top-level keys, assign via `Object.assign`, notify only if changed. Return state.
  - Add `mutate(mutator)`: call `mutator(state)` (in-place), notify once, return state. Intended for nested object/Map/Set changes; callbacks must name their parameter `draft` (convention used by lint rule).
  - Keep `update(updater)` as an alias only if existing tests need it; update docs/tests accordingly.
  - Subscribe/unsubscribe behavior and listener error isolation remain.
  - Add local ESLint rule `local/no-direct-state-mutation` (or configurable equivalent):
    - Flags `AssignmentExpression` whose left side root identifier is `state` (e.g. `state.x =`, `state.x.y =`, compound assignments).
    - Flags `UpdateExpression` on `state.x` and `delete state.x`.
    - Does **not** flag identifiers named `draft`, local variables, or files `src/app/store.js`/`src/app/initialState.js`.
    - Optionally flags mutator method calls on `state.<collection>.set/add/delete/clear`? If implemented reliably, include; otherwise list known nested sites in F2 tasks and add a `git grep` gate.
    - Configure rule for `src/app/**/*.js` and `src/app.js` only (tests excluded).
- **AC:**
  - Store tests cover: shallow-equal skip/no notify, changed patch notify, updater function, `mutate` notifies once, subscriber exception isolation, stable object identity.
  - Virtual lint tests: direct assignment in `src/app/services/probe.js` fails; same code in `src/app/store.js` is allowed; `draft.x =` inside mutate callback is allowed.
  - Rule is enabled before per-file migrations; tasks may temporarily use a small allowlist ONLY per file while migrating in the same wave, with the allowlist empty at the end of W2.
- **Verification:** `npm test -- tests/store.test.js tests/lintBoundaries.test.js`, `npm run lint`.

#### F2.2 Wire `store` into container and all app consumers — M
- **Depends:** F2.1.
- **Owner:** coordinator (shared files).
- **Files:** `src/app/container.js`, `src/app.js`, `tests/helpers/appHarness.js` (only if interface changes), `src/app/contracts.js` (temporary note; final in F4).
- **Changes:**
  - `createAppServices({ store, api, ... })` passes both `store` and `state = store.getState()` to every factory: `createCore`, `createRecompute`, all `create*Service`, `createViewService`, `createActionsService`. Keep `state` reads to minimize behavior change.
  - `startApp` creates/uses the same store and passes `store` to `installErrorHandlers` (or writer callback), coordinator callbacks, and view; keep `window.__bourseTest.state` pointing to the stable state object.
  - Test harness returns store (already does); add one test in `tests/appServices.test.js` or new `tests/storeIntegration.test.js` that subscribes and asserts a state change through a service triggers notification after migration (can be added in F2.3+ as files migrate; at least one end-to-end store notification test required by end of F2).
- **AC:** no runtime behavior change; existing tests green; every service/action/view/core/recompute factory receives `store` (grep/export check); no direct `state.x =` in `container.js`/`app.js` after F2.3.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F2.3 Migrate `app.js`, `core.js`, `recompute.js`, `errorReporting.js` to store writes — M
- **Depends:** F2.2.
- **Files:** `src/app.js`, `src/app/core.js`, `src/app/recompute.js`, `src/app/errorReporting.js`, `tests/errorReporting.test.js`, `tests/appServices.test.js` (add coverage).
- **Changes:**
  - Replace every direct `state.* = ...` (~33 sites total: `app.js` 23, `core.js` 4, `recompute.js` 5, `errorReporting.js` 1) with `store.setState({...})` or `store.mutate((draft) => {...})`. Batch related fields where ordering is not observable (e.g., teardown in `deactivateAsFollower`, `createInitialState`-adjacent fields).
  - `installErrorHandlers` should accept `store` (preferred) or a `recordError` callback; keep backward-compatible signature for existing tests if convenient.
  - Preserve render/recompute timing exactly; no render calls added or removed.
- **AC:** lint rule reports zero violations in these files; `errorReporting.test.js` updated and passing; full checks and E2E green.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F2.4 Migrate `view.js` and `actions.js` to store writes — M
- **Depends:** F2.2.
- **Files:** `src/app/view.js`, `src/app/actions.js`, `tests/ui.test.js`, new action tests later in F6.1.
- **Changes:**
  - Replace direct writes (~49 total: `view.js` 19, `actions.js` 30), including nested `state.ui.modal`, `state.ui.sheet`, `state.ui.diag`, `state.radarDraft`, `state.radarState`, `state.radarSearch`, `state.ui.alertGroupOverrides` if present.
  - For nested `ui` state, prefer immutable patch (`store.setState({ ui: { ...state.ui, modal: next } })`) or `store.mutate((draft) => { draft.ui.modal = next; })`; ensure shallow-equality notifications happen when `modal` changes.
  - Keep event-handler behavior / immediate render calls identical.
- **AC:** lint rule zero violations in both files; E2E `keyboard`, `backup-restore`, `open-market` settings/diagnostics/radar checks pass; `tests/ui.test.js` adjusted as needed.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F2.5 Migrate `sessionService.js` and `marketService.js`, and use `jobRunner`/job config for session jobs — L
- **Depends:** F2.2, F3.1 (for job config API); can start store-only migration after F2.2 and finish job wiring after F3.1.
- **Files:** `src/app/services/sessionService.js`, `src/app/services/marketService.js`, `tests/appServices.test.js`, `tests/session.test.js`, `tests/appJobs.test.js`.
- **Changes:**
  - Migrate ~63 direct assignments (`sessionService` 37, `marketService` 26) plus nested `Map.set` (`instrumentCatalog.set` in `applyDisplaySession`) using `store.setState`/`store.mutate`.
  - Move `ensureTradingDates` scheduling/throttle to `createJobRunner` with constants in `jobConfig.js` (5-minute attempt throttle currently hardcoded; single-flight via `state.jobs.tradingDates` compatibility).
  - Keep `maybeRetryOfficialDaily` delay schedule behavior exact (5/10/20/30/60/120/240 minutes); expose the delay constants in `jobConfig.js`; if the attempt itself is not wrapped in jobRunner, document why in a comment and task report (the schedule is not a generic cooldown). Preserve `state.dailyRetry`, retry tests, and `state.jobs.dailyRetry` if used by tests/hooks.
  - Preserve `state.jobs.tradingDates` / `state.jobs.market` / `state.jobs.dailyRetry` compatibility for E2E `waitIdle` and tests.
  - `snapshotLivePeaks` is not present in baseline code; do not invent it. Report as N/A.
- **AC:** lint zero violations; `session.test.js`, `appServices.test.js`, `appJobs.test.js` pass; E2E open-market, closed-session, closing-fallback, stale-session, rate-limit-recovery pass; retry timing tests unchanged in behavior.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F2.6 Migrate `queueService.js` to store writes — M
- **Depends:** F2.2.
- **Files:** `src/app/services/queueService.js`, `tests/appJobs.test.js` / `tests/queueBackfillBridge.test.js`.
- **Changes:**
  - Migrate ~12 direct writes (`queueBackfill`, `queueBackfillWorker`, `queueBackfillChain`, etc.) via store; keep worker lifecycle and cancellation semantics identical.
  - Keep `state.queueBackfill` shape used by UI/E2E (`jobId`, `total`, `done`, `failed`, `running`, `errors`, `symbol`, `startedAt`).
  - Optionally (recommended under F4.2) inject `queueBackfillUrls` via deps instead of importing from `api.js`; if done, keep default binding for compatibility.
- **AC:** lint zero violations; queue-backfill E2E pass including cancel/resume and `maxActive <= 3`; unit bridge tests pass.
- **Verification:** `npm run check`, `SCENARIO=queue-backfill npm run test:e2e`.

---

### Phase F3 — Job Runner, Job Config & Render Scheduler Integration

#### F3.1 `jobRunner` enhancements + `src/app/jobConfig.js` — M
- **Depends:** none (can run parallel with F2.1; merge before F3.2/F3.3).
- **Files:** `src/app/jobRunner.js`, new `src/app/jobConfig.js`, `tests/jobRunner.test.js`, `AGENTS.md` (note only; docs in F8.1).
- **Changes:**
  - Create `src/app/jobConfig.js` with named frozen constants mirroring current behavior exactly:
    - `CATALOG_JOB`: initial delay 800 ms (currently `setTimeout(..., 800)` inside `kickCatalogJob`), failure cooldown 30 min, force-pending, same-Tehran-day freshness check.
    - `WATCHLIST_JOB`: failure cooldown 60 s, recheck-pending behavior.
    - `VOLUME_JOB`: failure cooldown 10 min, partial-refresh retry cooldown 15 min, pending `minDays` merge.
    - `SECTOR_JOB`: no failure cooldown (single-flight + attempted-set behavior), force clears attempted set.
    - `SESSION_JOB`: trading dates attempt throttle 5 min, daily retry delays `[5,10,20,30,60,120,240]` minutes, daily attempt throttle 2 min.
    - `CACHE_RETENTION`: keep current no success/failure cooldown; once-per-Tehran-day guard remains in service.
  - Extend `createJobRunner` while keeping existing API/tests:
    - Support options passed to `run(task, options)` with an optional pending-merge function/config (for volume `minDays`), `force`, `delayMs`, progress via task ctx `{ setProgress, name }`.
    - Ensure pending re-run preserves `force` OR-merge and merges payload/options deterministically (default: replace with latest but merge `force` via OR; volume passes explicit merge for `minDays = max`).
    - Cooldowns use injected `clock`, set after success/failure per config; `force` bypasses cooldown but never starts a second concurrent run.
    - Return contract stays compatible with existing tests (`Promise<{ok:true,value}|{ok:false,error}|{ok:true,skipped:true}>`); if services need rejection semantics, they handle `.ok === false` and rethrow/record error.
  - Add/keep tests: overlapping runs ignored/pending, pending re-run payload merge, force during cooldown, cooldown expiry with fake clock, failure captures error + resets running, progress initial/reset, `setProgress`, listener errors.
- **AC:** `jobRunner` unit tests cover all new options with fake timers; no real timers in tests; `jobConfig.js` has no magic numbers left in migrated services (except UI-dependent constants explicitly documented).
- **Verification:** `npm test -- tests/jobRunner.test.js`.

#### F3.2 Migrate catalog + watchlist jobs to `jobRunner` (and store writes) — L
- **Depends:** F2.1, F2.2, F3.1.
- **Files:** `src/app/services/catalogService.js`, `src/app/services/watchlistService.js`, `src/app/container.js` (injection wiring; coordinator), `tests/appJobs.test.js`, `tests/appServices.test.js`.
- **Changes:**
  - Replace ad-hoc flags/backoff in these files: `state.catalogBackoffUntil`, `state.catalogForcePending`, `state.jobs.catalog`, `state.watchlistBackoffUntil`, `state.watchlistRecheckPending`, `state.jobs.watchlist`, `state.watchlistJob` manual lifecycle.
  - Use `createJobRunner` for single-flight/cooldown/pending; preserve:
    - catalog 800 ms initial delay, per-Tehran-day cached scan skip, failure cooldown 30 min, force pending re-run;
    - watchlist needs-work check, failure cooldown 60 s, recheck pending re-run, `state.watchlistJob` progress shape (`running/done/total/message/error`) and `state.derivedErrors.watchlist`;
    - exact toast/error messages and `updateJobStatus()` calls.
  - Migrate all direct state writes in both files (~19 direct + nested Map sets in catalog/watchlist) to store writes per F2.
  - Keep compatibility fields `state.jobs.catalog`, `state.jobs.watchlist` as promises or null for E2E `waitIdle`/tests; if removed, update helpers/tests in the same task and document why (prefer preserving).
  - Remove now-unused initial state fields only after grep confirms no test/E2E references; update `initialState.js` (coordinator/shared owner).
- **AC:** `catalogBackoffUntil`/`watchlistBackoffUntil` no longer exist in runtime logic (or only as removed fields); tests in `appJobs` cover throttle/backoff/pending/force/error; E2E open-market, halted-catalog, multi-tab, backup-restore pass; lint zero violations in these files.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F3.3 Migrate sector + volume jobs to `jobRunner` (and store writes) — L
- **Depends:** F2.1, F2.2, F3.1.
- **Files:** `src/app/services/sectorService.js`, `src/app/services/volumeService.js`, `src/app/container.js` (wiring), `tests/appJobs.test.js`.
- **Changes:**
  - Wrap `kickSectorJob` and `kickVolumeJob`/`runVolumeJob` in `createJobRunner` with config from `jobConfig`; preserve:
    - sector: single-flight, `state.sectorAttempted` set (wrap Map/Set mutations via `store.mutate`), force clears attempted, cached-info persistence, progress shape `state.sectorRefresh`, derived errors, exact messages/copy;
    - volume: single-flight, failure cooldown 10 min, partial-refresh cooldown 15 min (based on `volumeMeta.builtAt`), pending `minDays` max merge, progress `state.volumeBuild` (done/total/running/error), `volumeFailedAt` reset/record, exact messages/toasts.
  - Migrate direct writes (~17) + nested Map/Set mutations to store.
  - Keep `state.jobs.sectors`/`state.jobs.volumes` compatibility for E2E/tests unless updated consistently.
  - Consider `state.volumeFailedAt: 0` after success: on error the runner alone cannot set `state.volumeFailedAt`; keep an `onError` hook/record field via store so stale DB cooldown and runner cooldown are consistent. Do not change cooldown semantics; tests should assert both the runner state and persisted/derived error behavior where observable.
- **AC:** unit tests for sector/volume throttle, force, pending minDays, error path, progress; E2E open-market, closed-session, radar checks pass; lint zero violations.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F3.4 Integrate `createRenderScheduler` into `view.js` — M
- **Depends:** F2.2, F2.4.
- **Files:** `src/app/view.js`, `tests/renderScheduler.test.js` (extend) or new `tests/viewScheduler.test.js`, `src/app/initialState.js` (remove obsolete fields if no references).
- **Changes:**
  - Replace manual `requestAnimationFrame`/`state.viewRenderRaf`/`state.pendingViewRender` logic in `view.js:102-119` with `createRenderScheduler({ requestFrame, cancelFrame, isOverlayOpen: hasOpenOverlay, isEnabled: () => state.ready, render: ... })`.
  - Preserve: rAF coalescing; no render while disabled/not ready; defer when overlay open; flush/resume when overlay closes (`renderOverlays` currently calls `requestViewRender()` when `pendingViewRender`; replace with `scheduler.flush()` or equivalent).
  - Before removing `pendingViewRender`/`viewRenderRaf` from `initialState.js`, grep across `src`, `tests`, `tests/e2e` and update references; E2E/tests must not rely on removed fields (add scheduler-facing tests).
  - Keep fallback if `requestAnimationFrame` is unavailable? Browser/test stubs define it; preserve graceful behavior without changing UI semantics.
- **AC:** `view.js` imports and uses `createRenderScheduler`; no manual `requestAnimationFrame` call in `view.js`; unit tests with fake rAF cover coalescing, disabled, overlay defer, flush after overlay close; E2E unchanged.
- **Verification:** `npm run check`, `npm run test:e2e`.

---

### Phase F4 — Contracts, DI, Typedefs

#### F4.1 Align `src/app/contracts.js` with real implementations — S
- **Depends:** F1 (can run parallel with F2/F3; final check after F3).
- **Files:** `src/app/contracts.js`, `tests/lintBoundaries.test.js` (if adding contract test).
- **Changes:** Correct all service method lists to actual returned objects (`createMarketService` has `{ checkMarketStatusLight, refreshMarket }` etc. — verify against each factory), `createTabCoordinator` actual API `{ start, stop, requestTakeover, getState, tabId }`, `createJobRunner` final API after F3.1, `createStore` API after F2.1, `startApp` deps after F4.2. Remove nonexistent methods (`release`, `role`, `state`, `kickDerivedJobs`, etc.) or add them if intended (prefer docs truthful). Decide fate of `SERVICE_NAMES` with F6.3 (remove if unused; if kept, include all services incl. `maintenance`).
- **AC:** every documented method exists on the corresponding factory return (add a unit test that constructs services via harness and checks documented surface if practical); docs contain no stale names.
- **Verification:** `npm run check`, optional contract test.

#### F4.2 Make `startApp` DI contract truthful — S
- **Depends:** F2.2 (for store wiring).
- **Files:** `src/app.js`, `src/app/container.js` (if passing api/isOnline), `src/app/contracts.js` (coord with F4.1), tests if any (`tests/helpers/appHarness.js`).
- **Changes:**
  - Current actual deps: `createDbClient`, `createRepository`, `coordinator`. Recommended minimal extension: also accept `api` (pass to `createAppServices` instead of imported default when provided) and `isOnline` (pass through); keep defaults. Document that DOM/platform globals remain browser-based for now.
  - Remove the false claim that `now`, `window`, `document`, `navigator` are injected; either implement a small `platform` dependency actually used (optional) or remove from JSDoc/contracts. Do not half-implement.
  - Update `app.js` JSDoc accordingly.
- **AC:** JSDoc/contracts match implementation; `createAppServices` receives injected api/isOnline when supplied; full gates pass.
- **Verification:** `npm run check`, `npm run test:e2e`.

#### F4.3 Refresh shared typedefs in `src/types.js` — S
- **Depends:** F1/F2 (can run parallel; final after F3 types).
- **Files:** `src/types.js`, `tests` only if type tests added.
- **Changes:**
  - Fix `WatchlistRow` to actual row shape: `{ id?: number|null, symbol: string, ins_code?: string|null, name?: string, buy_price?: number|null, sale_price?: number|null, note?: string, pe_cond_dir?: 'cheaper'|'expensive'|null, pe_cond_pct?: number|null, created_at?: string, updated_at?: string }`; remove phantom `pmode`, `targetPrice`, `mode`.
  - Align `Stock` with fields actually used by services/UI (include `priceFirst`, `dayMin`, `dayMax`, `bestLimits`, `sectorName`, `sectorPe`, `sectorPeEstimated`, `closingInfoApplied`, etc. as optional/actual), `SessionInfo` with `closingInfo` shape/`queueCapturedAt` etc.; add `Store`, `JobRunner`, `DiagnosticsSummary`, `BackupPayload` if useful for F5.
  - Remove or relocate `APP_EVENTS` if unused (coord F6.3; if kept and exported, use it or document why it is public API; otherwise delete).
- **AC:** typedefs match runtime objects in tests (add shape assertions in existing tests if useful); `tsc --noEmit` passes; no phantom fields.
- **Verification:** `npm run typecheck`, `npm test`.

#### F4.4 (Recommended small) Inject queue backfill URL builder — S
- **Depends:** F2.2.
- **Files:** `src/app/services/queueService.js`, `src/app/container.js`, `src/api.js` (no change unless default export), tests.
- **Changes:** Pass `queueBackfillUrls` (from api client or container) into `createQueueService` instead of direct import from `api.js`; default to current import only for backward compatibility if needed. Keeps service deps explicit and makes fake worker tests cleaner.
- **AC:** service can be constructed with a fake URL builder; queue-backfill tests/E2E pass.

---

### Phase F5 — Typecheck Expansion

#### F5.1 Include Phase 3 app modules in `tsc --noEmit` — M
- **Depends:** F2, F3, F4 (code should be settled first).
- **Files:** `tsconfig.json`, `src/app.js`, `src/main.js`, `src/app/actions.js`, `src/app/view.js`, `src/app/contracts.js` (and any files they import) for JSDoc/guards; possibly `tests` not included.
- **Changes:**
  - Remove `src/app.js`, `src/main.js`, `src/app/actions.js`, `src/app/view.js`, `src/app/contracts.js` from `exclude`; keep `tests/**`, `scripts/**`, `dist`, `coverage` excluded.
  - Fix resulting type errors with real JSDoc annotations/type guards; **no `@ts-ignore`/`@ts-expect-error`** in covered files. `checkJs` remains true; strict flags remain as currently configured unless owner approves tightening.
  - Keep `src/ui/**` explicitly excluded for now (UI progressive; if easily feasible, add a follow-up optional task, not a blocker). Document the explicit exclusion list reason in `tsconfig.json` comment/README.
- **AC:** `npx tsc --noEmit` passes with these modules included; grep shows no `@ts-ignore`/`@ts-expect-error` in `src/`; CI `npm run typecheck` runs same.
- **Verification:** `npm run typecheck`, `npm run check`.

#### F5.2 (Optional stretch, not required for exit) Include `src/ui/**` in typecheck — M
- **Depends:** F5.1.
- **Changes:** Add UI files to include, fix JSDoc/guards; if errors are extensive, add explicit per-file exclusions with a tracking note rather than disabling checkJs.
- **AC:** UI files checked or listed explicitly with justification; typecheck green.

---

### Phase F6 — Tests, Coverage & Unused Exports

#### F6.1 Direct unit tests for `actions.js` logic — L
- **Depends:** F2.4 (after store migration; can be authored alongside).
- **Files:** `src/app/actions.js` (only if extracting injectable DOM helpers is necessary), `tests/helpers/domStubs.js` (new helper, no new dependencies), new `tests/actions.test.js`, `tests/helpers/appHarness.js` (extend DOM stub builder), `vitest.config.js` (thresholds).
- **Changes:**
  - Extend harness to provide minimal fake DOM/event targets needed for action handlers (e.g. `document.getElementById` returns configured fake element with `value`, `checked`, `dataset`, `textContent`, `innerHTML`, `addEventListener`, `focus`, `closest`, `querySelector`; `document.createElement`/`body.appendChild` for download/clipboard fallback; `navigator.clipboard` stub; `URL.createObjectURL`/`revokeObjectURL` stub). No jsdom/happy-dom dependency.
  - Add tests for at least: settings change validation/persistence (valid + invalid + bounds), rule toggle persistence + state, stock form save add/edit + duplicate rejection + invalid fields, delete confirm flow, radar draft/apply/reset, search pick/clear, backup export payload creation + import preview/merge/replace confirmation with fake repo, diagnostics run/copy fallback path, `handleAction` routing for these actions.
  - If full DOM coupling makes a handler untestable, extract the pure decision logic into helper functions in actions.js or `src/domain/watchlistValidation.js` and test those; keep DOM-only glue thin.
  - Set `src/app/actions.js` line coverage threshold to at least **60%** in `vitest.config.js` once achieved; global thresholds unchanged or raised only if stable.
- **AC:** new action tests pass in Node without browser; coverage report shows `actions.js` lines ≥ 60%; E2E backup-restore/open-market/keyboard still pass; test suite stays fast (< 5s total).
- **Verification:** `npm run test:coverage`, `npm run check`, `npm run test:e2e`.

#### F6.2 Raise coverage for weak services — M
- **Depends:** F2/F3 migrations.
- **Files:** `tests/appJobs.test.js`, `tests/appServices.test.js`, `tests/queueBackfillBridge.test.js`, `tests/session.test.js`, `vitest.config.js`.
- **Changes:** Add focused tests for uncovered branches/paths:
  - `marketService`: status-light check, session open/close transitions, cached snapshot offline boot, trading-dates failure fallback, error paths.
  - `queueService`: worker creation failure, error message in day result, storage save error recording, finish success/failure/cancel toasts, single active job guard, offline/unsupported/no-window guards.
  - `watchlistService`: needs-work false path, pending recheck, multiple watchlist rows, cache freshness branches, failure cooldown.
  - Also cover view overlay/sync paths if needed via `tests/ui.test.js` or new tests where feasible (not required to hit high view.js coverage if DOM-heavy; target `view.js` ≥ 40% lines as a stretch, not blocker).
  - Add per-file thresholds once achieved: `src/app/services/queueService.js` lines ≥ 75%, `src/app/services/marketService.js` lines ≥ 75%, `src/app/services/watchlistService.js` lines ≥ 75%; global stays ≥ current minimums. Update README coverage claims.
- **AC:** thresholds enforced in `vitest.config.js`; `npm run test:coverage` passes; tests deterministic with fake timers/harness.
- **Verification:** `npm run test:coverage`, `npm run check`.

#### F6.3 Remove unused exports + add automated check — S/M
- **Depends:** F4.3 for typedef/exports decisions; can run parallel after F1.
- **Files:** `scripts/check-unused-exports.mjs` (new), `package.json` (script, maybe add to `check` and CI later per owner), `tests` for script? optional, `src/types.js`, `src/app/contracts.js`, any dead exports found.
- **Changes:**
  - Remove `APP_EVENTS` and `SERVICE_NAMES` if unused (or use them genuinely; do not keep dead exports). Audit for other unused exports with a script.
  - Implement `scripts/check-unused-exports.mjs` with Node built-ins only (no new dependency): scan `src/**/*.js` exported names (named function/class/const declarations and `export { ... }` re-exports), then scan imports in `src`, `tests`, `scripts` (including dynamic import string paths if feasible); fail on exports with zero import references; allowlist intentional test-only helpers (`setFormatIntlFactoryForTests` and type-only JSDoc exports if any) in a documented array. Handle default exports (report only if file unused? or ignore default for now with note). Keep heuristic simple and documented; no false positives on current tree at exit.
  - Add `"check:exports": "node scripts/check-unused-exports.mjs"` to `package.json`; include it in `npm run check` (update AGENTS/README and CI accordingly; `check` becomes lint + format:check + typecheck + test + check:exports, OR keep `check` as original and add separate CI step — pick one and update docs consistently; recommended include in CI at least; spec says include in `check`).
- **AC:** script passes on clean tree; a temporary fake unused export causes nonzero exit (document/test via a temp fixture or unit-test exported parser function); no runtime deps; CI runs it.
- **Verification:** `npm run check:exports`, `npm run check`.

#### F6.4 Keep fixture location and document deviation — S
- **Depends:** none.
- **Files:** `AGENTS.md`, `README.md` (and any docs referencing `tests/fixtures`).
- **Changes:** State explicitly that fixtures live in `tests/e2e/fixtures/` (intentional deviation from original spec `tests/fixtures/`) and that `tests/e2e/fixtures/README.md` is the contract. Ensure no stale paths remain.
- **AC:** grep for `tests/fixtures` only appears where noting the original spec path, if at all; docs consistent.

---

### Phase F7 — Minor Bug, Script & CI Fixes

#### F7.1 Fix tab coordinator `previous` argument and bfcache resume — M
- **Depends:** F1.1 (can run parallel with F2).
- **Files:** `src/app/tabCoordinator.js`, `tests/tabCoordinator.test.js`, `src/app/contracts.js` (coord F4.1).
- **Changes:**
  - Fix `emit(reason)`: compute `previous = lastSnapshot` before assigning `lastSnapshot = next`, then call `onRoleChange(next, previous, reason)`. Ensure initial emit previous is null (document) and tests assert previous values for at least follower start, takeover yield, leader timeout, duplicate-leader step-down.
  - Handle bfcache: when leader receives `pagehide`, release lock/heartbeat and post `leader-pagehide` as today, but mark page suspended and transition role safely (either set role `'follower'`/`'checking'` without auto-claiming while hidden, and on `pageshow` re-run election). On `pageshow` (when not stopped): re-attach/start election without duplicating event listeners; in Web Locks mode call `tryAcquireLockIfAvailable()` (or queue waiting lock if another leader exists), in broadcast mode probe/heartbeat or become leader if no leader; emit role changes with reason `'resumed'`. In app, `handleRoleChange` must tear down/restart DB/jobs correctly (may need a short test with fake coordinator/app dependencies or unit test coordinator only; E2E multi-tab must pass).
  - Keep `stop()` idempotent and remove `pageshow` listener.
  - Add unit tests: `pagehide` then `pageshow` re-acquires leadership when free; `pageshow` becomes follower when another leader holds lock; no duplicate emits/timers; previous snapshot assertions.
- **AC:** tests cover previous argument and pagehide/pageshow; E2E multi-tab passes (second tab block, takeover, leader close reclaim); no role flapping.
- **Verification:** `npm test -- tests/tabCoordinator.test.js`, `SCENARIO=multi-tab npm run test:e2e`, full check.

#### F7.2 Cross-platform Chrome resolution for smoke (extract shared helper) — S
- **Depends:** none.
- **Files:** new `scripts/chrome-path.mjs`, `scripts/e2e.mjs`, `scripts/smoke.mjs`, `tests` optional for helper.
- **Changes:** Extract `resolveChromePath()`/`chromeCandidates()` from `e2e.mjs` into `scripts/chrome-path.mjs` (CHROME_PATH → system candidates per OS → channel chrome fallback signal → clear error). Use it in `smoke.mjs` instead of hardcoded `C:\Program Files\...`. Keep `e2e.mjs` behavior identical (mac/linux/windows candidates, channel fallback, error text). `smoke.mjs` launch should try resolved executablePath then `channel: 'chrome'`, or print clear error.
- **AC:** `git grep -n "Program Files" scripts/smoke.mjs` empty; `node scripts/smoke.mjs` with `CHROME_PATH` invalid/missing gives clear error; E2E still passes; no runtime deps.
- **Verification:** `npm run test:e2e`, manual check of error path; lint/format.

#### F7.3 CI order/coverage report — S
- **Depends:** F6.3 script name if added.
- **Files:** `.github/workflows/ci.yml`, `package.json` (if check script changes).
- **Changes:** Move `npm run size` to immediately after production `npm run build` + hook grep + license checks, before `npm run test:e2e` (which rebuilds with hooks). Add `npm run check:exports` step (or rely on updated `npm run check` in step list; ensure CI runs it). Optionally upload `coverage/` artifact (not blocking). Keep 15-minute timeout and failure artifact upload.
- **AC:** workflow YAML valid; steps run size against production build; export check runs; timeout remains; upload failure artifacts remains.
- **Verification:** YAML parse/lint (no local CI run possible; document expected job sequence).

#### F7.4 Optional: Extend docs about `allowedHosts: true` preview risk — S
- Already partially documented; included in F8.1. Optional small docs note if not covered.

---

### Phase F8 — Documentation & Final Verification

#### F8.1 Update README and AGENTS.md accurately — M
- **Depends:** all previous.
- **Files:** `README.md`, `AGENTS.md`, `src/app/contracts.js` (if not final), `docs/improvement-spec.md` (add status note pointing to this follow-up spec — do not rewrite original decisions).
- **Changes:**
  - README (Persian): architecture mentions store write API (`setState`/`mutate`), `jobConfig.js`, `renderScheduler` usage, lint DOM boundary rules, check:exports script, updated coverage thresholds, CI size ordering, fixture path note, smoke Chrome resolution; ensure all statements match code.
  - AGENTS.md: commands include new export check; clearly state enforced architecture rules (DOM globals blocked in pure/UI, services inject store, direct `state.x =` forbidden outside store/initial state, `jobConfig` for timings, `jobRunner` for background jobs, fixtures path); add guidance on adding jobs/runners and store mutations; keep subagent ownership rules.
  - Add note at top of `docs/improvement-spec.md`: "Implemented; follow-up remediation in docs/improvement-spec-followup.md" (status update only).
- **AC:** no stale claims; all scripts/methods/paths listed exist; docs link to follow-up spec; independent docs audit passes.

#### F8.2 Final full verification + independent audits — M
- **Depends:** F1–F8.1.
- **Files:** none except fixes from audit findings.
- **Steps:**
  1. Run full gate set (below).
  2. Run independent reviewer subagents (or coordinator review passes): architecture/lint/DOM/store audit, test-quality/coverage audit, docs accuracy audit, accessibility regression (axe/keyboard E2E must remain green).
  3. Verify production build excludes test hooks and includes licenses; dist/sw.js content-hash generated; size budget passes on production build.
  4. Verify `git status` clean of generated artifacts only (dist/coverage/test-results ignored) and commit small typed commits per task/wave (`chore:`, `fix:`, `refactor:`, `test:`, `docs:`).
- **Final acceptance checklist:**
  - [ ] `npm ci` (fresh) and all gates below pass.
  - [ ] ESLint probe proves DOM globals fail in pure/UI; no `navigator`/DOM refs in UI/pure; `src/ui/manageView.js` uses `state.isIOS`.
  - [ ] `local/no-direct-state-mutation` rule active; zero direct top-level state assignments in `src/app/**` and `src/app.js` (outside `store.js`/`initialState.js`); nested state mutations use `store.mutate` or documented explicit gateway.
  - [ ] `store.setState`/`mutate`/`subscribe` tested and used; at least one service-level store notification test.
  - [ ] `jobConfig.js` exists; catalog/watchlist/sector/volume jobs use `createJobRunner`; `renderScheduler` used in `view.js`; E2E passes.
  - [ ] `contracts.js`, `startApp` JSDoc, `types.js` match implementation.
  - [ ] `tsconfig` includes Phase 3 app modules; no `@ts-ignore`/`@ts-expect-error` in src.
  - [ ] `actions.js` lines coverage ≥ 60%; specified service thresholds ≥ 75%; coverage gate passes.
  - [ ] `check:exports` script passes, fails on fake unused export, runs in CI/check.
  - [ ] Tab coordinator `previous` tests + bfcache pagehide/pageshow tests pass; multi-tab E2E passes.
  - [ ] Smoke has no hardcoded C:\ path; CI sizes production build; docs updated.
  - [ ] Production build hook grep empty; licenses present; size budget passes.

---

## 6. Decisions Needed Before/During Implementation

| ID | Decision | Recommendation |
|---|---|---|
| D-F1 | DOM boundary enforcement mechanism | `no-restricted-globals` shared list; if it misses `typeof`/edge cases, add a tiny local AST rule with tests. Do not rely on `languageOptions.globals` because flat config merges globals. |
| D-F2 | Store write strategy | Explicit `setState(patch)` + `mutate(draft callback)` with `local/no-direct-state-mutation`; do not use a Proxy shortcut. Nested objects use immutable patches or `mutate`. |
| D-F3 | Unused-export check | Built-in Node script `scripts/check-unused-exports.mjs` with allowlist (no new deps). Alternative: approve `knip` devDependency later. |
| D-F4 | UI typecheck scope | Include all Phase 3 app modules now; keep `src/ui/**` explicitly excluded for this follow-up unless trivial; list exclusions in tsconfig/README. |
| D-F5 | bfcache behavior | Implement pagehide/pageshow re-election with tests; keep simple stop/start semantics and avoid duplicate listeners. |
| D-F6 | Fixture path | Keep `tests/e2e/fixtures/`; update docs to state intentional deviation from original `tests/fixtures/`. |

---

## 7. Milestones & Exit Criteria

### M-F1 — Boundaries + store core (F1, F2.1, F2.2, F7.1, F7.2)
- DOM ban enforced with lint tests; UI violation removed.
- Store API + mutation rule in place; container wired; tab coordinator fix + tests.
- Exit: lint/typecheck/tests green; existing E2E green.

### M-F2 — Integrated architecture (F2.3–F2.6, F3.1–F3.4, F4)
- All state writes through store; jobs use jobRunner/jobConfig; renderScheduler used; contracts/DI/typedefs aligned.
- Exit: zero direct state mutation lint violations; catalog/watchlist/sector/volume tests cover throttle/pending/force/progress; E2E green.

### M-F3 — Quality, tests, docs, final (F5, F6, F7.3, F8)
- Typecheck includes Phase 3 app modules.
- Actions coverage ≥ 60%, weak services ≥ 75%; export check enforced; CI ordering fixed; docs accurate; final full gates + independent audits pass.

**Definition of Done (overall):**
- All tasks F1–F8.1 complete and merged with green gates.
- No regression in the 12 hermetic E2E scenarios; no user-facing copy changes except none.
- Production build excludes `__bourseTest`/`__bourseApp`, contains licenses, passes size budget.
- Final report lists files changed, test/gate results, decisions taken, and any accepted residual risks.

---

## 8. Traceability

| Audit finding | Tasks |
|---|---|
| DOM global ban not enforced; UI uses `navigator` | F1.1, F1.2, F8.1 |
| Store writes unused; 195 direct state writes | F2.1–F2.6, F3.2, F3.3, F6.2 |
| `jobRunner` partial; `jobConfig` missing; `renderScheduler` orphan | F3.1–F3.4 |
| Contracts/DI drift; stale `WatchlistRow` | F4.1–F4.3 |
| Phase 3 modules excluded from typecheck | F5.1 |
| Weak coverage in actions/view/services; no action tests | F6.1, F6.2 |
| Unused exports; no export check | F4.3, F6.3 |
| `tabCoordinator` previous snapshot; bfcache | F7.1 |
| Smoke hardcoded Chrome; CI size order | F7.2, F7.3 |
| Docs overstate enforcement; fixture path deviation | F6.4, F8.1 |
