# Bourse PWA — Improvement Spec & Task Plan

Status: **Implemented; follow-up remediation in [docs/improvement-spec-followup.md](./improvement-spec-followup.md)**
Version: 1.0 (2026-12-28)
Target baseline: "hardened v1": same product scope, stronger correctness, testability, PWA lifecycle, data safety and maintainability.

This spec turns the deep-review findings into an executable plan. It intentionally keeps the product constraints from `prompt.md` intact:
static PWA, no backend, no sync, no Push, no Telegram, no Excel, no user-facing JSON editor, no public CORS proxies, local-only SQLite storage, no `localStorage` for app data.

---

## 1. Goals & Non-Goals

### Goals
1. Fix the known correctness bugs and README/code contradictions.
2. Make the non-pure layers (DB, repository, API queue, worker, app orchestration) testable and tested.
3. Replace the live-network E2E suite with a deterministic, fixture-driven E2E suite that runs in CI; keep an optional live smoke test.
4. Decompose `src/app.js` into bounded, injectable modules and establish architecture boundaries.
5. Add static checks: lint/format, type checking (incremental), CI, coverage.
6. Harden the PWA lifecycle: content-hashed service worker, update UX, safe multi-tab behavior.
7. Add data-safety primitives: backup/restore, diagnostics, cache retention, legacy-table cleanup.
8. Improve performance hot spots and accessibility to an auditable baseline.
9. Bring repository hygiene and documentation up to date (git, CI, license/notices, README, AGENTS.md).

### Non-Goals
- No framework migration (no React/Vue/Svelte); keep the string-template render architecture.
- No visual redesign; only targeted accessibility and clarity fixes.
- No new runtime dependencies unless explicitly approved (expected: **zero** new runtime deps).
- No backend, accounts, sync, push notifications, Telegram, Excel, or user JSON editor.
- No changes to trading rules/semantics beyond the explicit fixes listed in Phase 1.
- No TypeScript rewrite of every file; type safety is incremental (see §6 Decision 4).

---

## 2. Target Architecture (after this spec)

```text
index.html
src/
  main.js                    # SW registration + update banner hook + startApp()
  app.js                     # thin composition root only (< ~400 lines)
  types.js                   # JSDoc shared typedefs (Stock, WatchlistRow, Settings, Report, ...)

  app/
    store.js                 # state container + subscribe/notify
    jobRunner.js             # single-flight jobs, backoff/cooldown, pending re-run, progress
    renderScheduler.js       # rAF + overlay-deferred rendering
    tabCoordinator.js        # Web Locks leader election + BroadcastChannel takeover
    actions.js               # user actions (settings, watchlist CRUD, radar apply, overlays)
    services/
      marketService.js       # refreshMarket, status light, session display resolution
      sessionService.js      # daily file completeness, closing-info fallback, daily retry
      catalogService.js      # halted instrument catalog job
      watchlistService.js    # instrument info, queue observations, flow/price caches
      sectorService.js       # sector P/E job
      volumeService.js       # daily volume/close history job
      queueService.js        # live peak persistence + backfill orchestration + worker bridge

  api.js                     # createApiClient({fetch, sleep, now, config}) + default singleton
  db/
    worker.js                # SQLite WASM worker (OPFS/IndexedDB fallback)
    client.js                # RPC bridge
    repository.js            # domain queries
    migrations.js            # versioned schema (v4 by end of spec)
    sql.js                   # shared SQL/statement builders used by worker and Node tests
  domain/                    # pure logic (marketTime, normalize, metrics, session, catalog,
                             # queueHistory, volumeHistory, watchlistValidation)
  conditions/                # declarative registry + engine (unchanged layering)
  ui/                        # render functions (pure where possible; DOM only in app/actions)
  utils/                     # format (cached Intl), html
  workers/
    queueBackfillWorker.js   # pure message protocol; HTTP goes through main-thread API queue

scripts/
  generate-sw.mjs            # thin wrapper over sw-template.mjs
  sw-template.mjs            # pure policy: content hash version + fetch routing rules
  e2e.mjs                    # runner: builds test build, starts preview, loads scenarios
  e2e-live.mjs               # optional live-network smoke
  check-bundle.mjs           # size budget check
  smoke.mjs

tests/
  unit (vitest): domain, conditions, db/repository with node:sqlite, api client, jobRunner,
                 tabCoordinator logic, sw-template, formatters, validation
  e2e/ (playwright-core + system Chrome): scenario modules + fixtures
    fixtures/                # frozen sanitized TSETMC responses
    scenarios/*.mjs          # independent scenarios (can be developed by separate subagents)
  helpers/
    sqliteTestAdapter.js     # node:sqlite -> DbClient-compatible async adapter
```

Architecture rules (enforced by lint + review):
- `domain/`, `conditions/registry.js`, `utils/` must not import `ui/`, `app/`, `db/`, `api.js`, or DOM globals.
- `ui/` must not import `api.js`, `db/`, or `app/`.
- Only `app/` and `main.js` may access `window`/`document`/`navigator` freely.
- Only `api.js` and `workers/queueBackfillWorker.js` message bridge may call `fetch` for TSETMC.
- No module writes app data to `localStorage`/`sessionStorage`.

---

## 3. Dependency & Execution Order

Phases are ordered by risk. Phases 1–2 must finish before the app decomposition (Phase 3) is merged, because tests are the safety net for the refactor.

```text
P0 Hygiene & guardrails
   └─► P1 Correctness fixes ──► P2 Test infra + hermetic E2E
                                      └─► P3 Decompose app.js ──► P4 Type/lint hardening
                                                                        └─► P5 PWA + multi-tab
                                                                               ├─► P6 Data safety
                                                                               ├─► P7 Perf + a11y
                                                                               └─► P8 Docs + DX
```

Some P6/P7 tasks (formatter cache, backup, retention) are independent and can run in parallel with P5 via subagents once P3 contracts are fixed.

---

## 4. Subagent Strategy (explicitly allowed)

Subagents (the `task` tool or Agent Manager worktrees) **should** be used where work is parallel and file ownership is disjoint. The parent/coordinator owns integration, commits and final verification.

### Golden rules for subagent work
1. Each subagent receives: task ID, acceptance criteria, allowed paths, commands to run, and required report format (changes, tests run, risks).
2. One owner per file. Subagents must not edit files outside their assigned path list. Shared files (`package.json`, `vite.config.js`, `scripts/e2e.mjs`, `README.md`) have a single assigned owner per wave.
3. New modules and tests are ideal subagent work. Sequential edits inside `src/app.js` are **not**; the coordinator wires each extracted module into `app.js` one at a time.
4. Use separate git worktrees/branches per subagent (e.g. Agent Manager worktree mode, branch `spec/t1-6-sw-policy`). The coordinator merges after gates pass.
5. Every subagent must run the relevant gates before reporting: `npm run lint`, `npm run typecheck`, `npm test`, and (if it touches runtime behavior) `npm run test:e2e`.
6. If a subagent discovers the spec is ambiguous or a contract must change, it reports back instead of unilaterally changing shared contracts/types/fixtures.
7. Fixtures and shared typedefs (`src/types.js`, `tests/fixtures/`) are created first by the coordinator or a single designated owner, then treated as read-only contracts by other agents.

### Suggested subagent waves

| Wave | Parallel subagent tasks | Coordinator work |
|---|---|---|
| W0 | — (single owner) | T0.1–T0.5 repo/tooling/CI baseline |
| W1 | T1.1+T1.3 (normalize), T1.2 (dead code), T1.4 (API client), T1.6 (SW policy), T2.1 (SQLite adapter + repository tests), T2.3 (fixtures) | T1.8 hook gating, package scripts, reviews/merges |
| W2 | T1.5 (worker bridge, after T1.4), T1.7 (N-day unify), T2.4 scenario runner skeleton, T7.1 (Intl cache), T7.2 (sector label map) | T2.5 scenarios, integration |
| W3 | T3.1 contracts first (coordinator), then parallel new modules: T3.2 marketService, T3.3 jobRunner+jobs, T3.4 queueService, T3.5 actions/validation — each writes **new files + tests** | T3.6 wires `app.js`, deletes old code; T3.7 lint boundaries |
| W4 | T4.x typing/lint cleanups by module; T5.1 SW update; T5.2 tabCoordinator; T5.3 diagnostics; T6.x retention/backup; T7.3 a11y; T8.x docs | Integration, shared files, final E2E |
| W5 | Independent **reviewer subagents**: code-review diff, security/privacy audit, accessibility audit, test-quality audit, README accuracy audit | Resolve findings, final gates |

---

## 5. Detailed Tasks

Each task lists: objective, changes, acceptance criteria (AC), verification, and size (S/M/L).
Definition of Done for every task: implementation + tests + docs touched where relevant + `lint`, `typecheck`, `test` green + no regression in hermetic E2E.

### Phase 0 — Repository, Tooling & Compliance

#### T0.1 Initialize version control baseline — S
- `git init`, ensure `.gitignore` excludes `node_modules/`, `dist/`, `test-results/`, `.vite/`, logs; commit current tree as baseline.
- AC: repo initialized; baseline commit tagged `baseline-pre-spec`; no build artifacts or secrets tracked.

#### T0.2 Package metadata & scripts — S
- Update `package.json`: `engines.node >= 24` (decision D3), `packageManager`, scripts: `lint`, `format`, `format:check`, `typecheck`, `check` (lint+typecheck+test), `test:coverage`, `test:e2e`, `test:e2e:live`, `smoke`, `size`.
- AC: all scripts runnable and documented; README Node requirement updated.

#### T0.3 License & third-party notices — S
- Add project `LICENSE` (owner decision D1; recommendation MIT).
- Add `THIRD_PARTY_NOTICES.md`; copy `wa-sqlite` MIT license into `public/licenses/` so Vite copies it to `dist/licenses/`; link from README.
- AC: `dist/licenses/` contains Vazirmatn OFL and wa-sqlite MIT after build; notices accurate.

#### T0.4 Lint + formatter baseline — M
- Decision D2: ESLint 9 flat config + Prettier (recommended) or Biome.
- Configure for browser + worker + Node script files; `no-unused-vars`, `no-floating-promises`-equivalent (or plugin), `no-console` allow `warn/error`, restricted imports from §2.
- Apply formatting in a dedicated commit (no logic changes) so later diffs stay readable.
- AC: `npm run lint` and `npm run format:check` pass on baseline; rules documented in `AGENTS.md`.

#### T0.5 CI pipeline — M
- Add `.github/workflows/ci.yml`: Node 24, `npm ci`, `lint`, `typecheck`, `test`, `build`, hermetic `test:e2e` (system Chrome on ubuntu-latest, or install Chromium), upload `test-results/` artifacts on failure.
- Add a check that production build (`npm run build` without E2E flag) does **not** contain the test hook string.
- AC: workflow green on a PR; failed E2E uploads screenshots; CI runs under ~15 minutes.

#### T0.6 Immediate README corrections — S
- Fix known contradictions now: file tree, DB tables (`queue_daily_history`, `instrument_catalog`), test file list/count, "max 3 concurrent" claim, missing `smoke`/new scripts.
- AC: README matches current code; final full docs refresh remains T8.1.

---

### Phase 1 — Correctness Fixes (P0)

#### T1.1 Fix real-flow "estimated" flag and legal values — S
- `normalizeClientToday`: set `estimated` to `true` only when at least one individual value was missing/derived (prefer per-record flag semantics: derived from volume × price); when API provides values, `estimated: false`.
- Map `buy_N_Value`/`sell_N_Value` into `buyLegalValue`/`sellLegalValue` when present, matching history records; keep absent as `null`.
- AC: unit tests: exact values ⇒ `estimated=false`; missing value with price ⇒ `estimated=true`; missing value without price ⇒ value `0`/estimated handled; UI "برآوردی" only on true; rule messages unchanged otherwise.

#### T1.2 Remove dead/misleading helpers — S
- Delete or implement `getNextMarketOpen` (`domain/marketTime.js`); do not leave no-op code.
- Audit and remove confirmed unused exports (`formatDurationFa`, `formatJalaliShort`, `formatTradeDateLong`, `compactToDate`, `toPersianDigits`, etc.) after grep confirmation; keep anything actually used by tests intentionally.
- AC: no unused exported symbols in `src/` per lint/knip-style check; unit tests still pass.

#### T1.3 Board field normalization consistency — S
- Add a single `pickBoard(row)` helper accepting `cGrValCot` and `cgrValCot`; use it in `isOrdinaryStock`, `normalizeStockRow`, and any catalog merge.
- AC: tests for both key spellings produce identical `board`; excluded TAL boards still filtered.

#### T1.4 Injectable API client + 429 retry policy — M
- Refactor `src/api.js` into `createApiClient({fetchImpl, sleep, now, performanceNow, config})`; export default singleton `api` + `API_CONFIG` for existing callers.
- Add generic `requestUrl(url, options)` used by the worker bridge; keep existing endpoint helpers.
- Retry policy: 429 sets global cooldown **and** may retry the failed request after cooldown (bounded by `retries`); ensure no retry storm (max attempts, jitter). Keep error messages Persian.
- AC (unit tests, mocked timers/fetch): concurrency ≤ `MAX_CONCURRENT`; timeout aborts; network/5xx backoff retries; 429 waits cooldown then succeeds on retry; exhausted retries throw typed `ApiError`; invalid JSON throws `invalidResponse`; URL builder encodes dates/codes; absolute URLs pass through.

#### T1.5 Route backfill worker HTTP through main-thread API queue — M
- Replace raw `fetch` in `workers/queueBackfillWorker.js` with a message RPC: worker sends `{type:'fetch', requestId, url, timeoutMs}`; main thread (`queueService`) executes `api.requestUrl` (queue + retry + cooldown) and replies. Worker remains sequential; threshold/history may be fetched sequentially or via queued requests (still within global limit).
- Keep cancellation (`terminate`) safe: pending RPCs ignored on closed job.
- AC: no `fetch` calls for TSETMC outside `api.js` (grep/lint check); hermetic E2E backfill works; unit tests for bridge handler (success, error, 429 retry, cancel); README concurrency claim becomes true.

#### T1.6 Service worker: content hash + safe caching policy — M
- Extract pure generator/policy into `scripts/sw-template.mjs`; `generate-sw.mjs` writes output using it.
- Version = SHA-256 of file names + **contents** (not sizes).
- Fetch policy:
  - precached assets: cache-first;
  - navigations: network-first with cached shell fallback (existing behavior);
  - any other same-origin GET (including same-origin API/proxy/JSON): **network-only, never cached**, no `ignoreSearch` matching;
  - cross-origin: untouched.
- Unit tests: same-size content edit changes version; precache list stable; classify/policy function returns expected route for asset/navigation/API paths.
- AC: same-origin proxy responses are never served stale; old cache buckets deleted on new SW activation.

#### T1.7 Unify N-day change computation — S
- Single domain function (e.g. `computeChangeFromCloses(latestPrice, priorCloses, days)`) used by both `computeNdayChange` (daily view) and `computeRadarChangePct` (radar).
- Keep existing data sources and defaults; document in code which source each UI uses. No behavior/default change unless approval says otherwise (decision D6 optional).
- AC: tests cover both adapters against identical close series and agree; edge cases (insufficient history, zero close, days=1) return `null`.

#### T1.8 Gate test/debug hook out of production — S
- Expose `window.__bourseApp` only when `import.meta.env.DEV` or `import.meta.env.VITE_E2E_HOOKS === '1'`; prefer a narrow `window.__bourseTest` object with read-only getters + explicit test methods when E2E build is used.
- E2E build script passes the env var; normal `npm run build` must not include the hook.
- AC: production build grep check in CI; hermetic E2E still able to inspect state; README documents the hook for tests only.

---

### Phase 2 — Test Infrastructure & Hermetic E2E

#### T2.1 Real-SQLite tests for DB layer (`node:sqlite`) — L
- Add `tests/helpers/sqliteTestAdapter.js` wrapping `DatabaseSync` from `node:sqlite` with async `query/run/exec/batch/upsertDailyVolumes` compatible with `DbClient`/`Repository`.
- Move `upsertDailyVolumes` SQL/parameter construction into `src/db/sql.js` and reuse from `worker.js`.
- Tests:
  - migrations v0→v1→v2→v3 succeed; re-running is idempotent; invalid migration rolls back; `user_version` matches.
  - Repository: settings defaults/normalization persist & reload; rule toggles; watchlist CRUD + unique symbol; snapshot set/get; sector cache; instrument info cache; price history cache; flow cache; `getVolumeMap` average excludes zero-volume days; `getDailyCloseMap`; `queue_daily_history` live peak `MAX` merge, historical overwrite, cached dates, stats window; closing snapshot.
  - `upsertDailyVolumes`: chunking (>400 rows), upsert, `keepDays` pruning.
- AC: `npm test` runs all DB tests in Node without browser; ≥ 90% line coverage for `repository.js`, `migrations.js`, `sql.js`.

#### T2.2 Job runner & render scheduler tests — M
- Implement `src/app/jobRunner.js` (single flight, progress, cooldown/backoff, pending re-run, force) and `src/app/renderScheduler.js` (rAF coalescing, defer while overlay open) as pure factories with injected clock/timers/scheduler.
- AC: unit tests for overlapping runs, pending re-run, cooldown expiry, error capture/progress reset, rAF coalescing, deferred render resumed after overlay close. (Used by Phase 3.)

#### T2.3 Frozen API fixtures — M
- Create `tests/fixtures/` sanitized, frozen responses with fixed dates (2026-12-21..26 style) covering:
  - `marketwatch`: ~15 ordinary stocks across 3 sectors + funds/rights/TAL-board excluded; includes best limits, P/E, some without P/E; enough for radar filters;
  - `instrumentInfo` per sector (including one with `sectorPE=0` to test median fallback);
  - `marketOverview`: open, closed, pre-open, closed-with-newer-activity-date-but-zero-trades;
  - `indexB2History` trading dates; `instrumentStateTop` with 2 halted ordinary symbols; price history for them;
  - `dailyHistory` complete and incomplete variants; `closingPriceInfo` valid/invalid; `clientTypeToday`/`clientTypeHistory`; `bestLimitsHistory` + `staticThreshold`.
- Add `tests/fixtures/README.md` describing shape, provenance (sanitized from real API), and how to update.
- AC: fixtures parse through all normalizers with zero errors; documented.

#### T2.4 Hermetic E2E runner + scenario modules — L
- Rework `scripts/e2e.mjs`: build with `VITE_E2E_HOOKS=1` (or reuse dist if present), spawn `vite preview` programmatically on a free port, wait for readiness, close cleanly, run scenario modules.
- Cross-platform browser resolution: `CHROME_PATH` → system Chrome → channel chrome → clear error; no hardcoded `C:\...` default.
- Route interception (`page.route('https://cdn.tsetmc.com/api/**')`) backed by fixtures with an in-test server state (e.g. mode: open/closed/pre/incomplete/429-once). Abort/redirect any unmatched TSETMC request so tests never hit the live API.
- Split existing scenarios into separate modules under `tests/e2e/scenarios/` exporting `{ name, run(ctx) }`.
- AC: `npm run test:e2e` passes **offline** (network disabled for the browser) and deterministically; fails on missing Chrome with clear message; produces screenshots under `test-results/`.

#### T2.5 Hermetic E2E scenario coverage — M
- Port existing checks and add new ones: open-market live flow; closed-market official daily flow; incomplete daily → closing-info fallback + notice; stale session; halted catalog + alerts; queue backfill start/cancel/resume through the API bridge (assert concurrency never exceeds 3); 429-once recovery; settings validation/persistence; duplicate symbol; 360px overflow all views; offline boot from SW cache.
- Optional `scripts/e2e-live.mjs` + `npm run test:e2e:live`: preserve current live assertions (CORS, real snapshots, halted symbols, closing-info) as an opt-in smoke.
- AC: all deterministic scenarios pass in CI; live test documented as non-blocking.

#### T2.6 Coverage reporting & thresholds — S
- Add `@vitest/coverage-v8`; `npm run test:coverage`; thresholds initially modest global (e.g. lines ≥ 70%) with explicit higher targets for pure modules as tests land; report in CI summary.
- AC: coverage report generated; thresholds enforced in `check`/CI and adjust only via spec update.

---

### Phase 3 — Decompose `src/app.js`

Safety rule: extract behavior **without changing UI copy or rule semantics**. Each extraction ships with scenario tests + hermetic E2E green before the next begins.

#### T3.1 Contracts, store & composition root — M
- Define `src/app/store.js` (getState/setState/update/subscribe, shallow equality guard) and shared typedefs in `src/types.js`.
- Define service interfaces and event names in `src/app/contracts.js` (or JSDoc typedefs): `MarketService`, `SessionService`, `CatalogService`, `WatchlistService`, `SectorService`, `VolumeService`, `QueueService`, `JobRunner`, `ApiClient`, `Repository`, `TabCoordinator`.
- Define dependency injection shape for `startApp({ api, repoFactory, clock, navigator, document, window })` so tests can construct the app with fakes.
- AC: contracts documented; no behavior change in this task; lint boundary rules added.

#### T3.2 Extract market/session services — L
- Move from `app.js`: `refreshMarket`, `checkMarketStatusLight`, `resolveMarketStatus` glue, `selectSessionDisplay` usage, `applyDisplaySession` (including closing-session merge), `ensureDailySession`, `ensureTradingDates`, `fetchMissingClosingStocks`, `maybeRetryOfficialDaily`, daily retry scheduling.
- Inject api/repo/store/clock. Keep messages and state outputs identical.
- AC: unit tests with faked api/repo/time for: open live fetch; closed+official daily; incomplete daily → closing fallback; stale fallback; retry schedule after failure/success; boot from cached snapshots offline; trading dates refresh failure fallback. Hermetic E2E unchanged.

#### T3.3 Extract background jobs — L
- Move `kickCatalogJob`/`runCatalogJob`, `kickWatchlistJob`/`runWatchlistJob`, `kickSectorJob`, `kickVolumeJob`/`runVolumeJob`, `ensureTradingDates`, `snapshotLivePeaks` into services under `src/app/services/` and `src/app/jobs/`, built on `jobRunner`.
- Replace ad-hoc backoff/flag fields with per-job runner config (constants in `src/app/jobConfig.js`).
- AC: unit tests for each job with fakes (throttle/backoff, pending re-run, progress callback, error path, force semantics); existing `state.jobs`-based test hook can expose a compatibility getter during transition.

#### T3.4 Extract queue backfill service — M
- Move `startQueueBackfill`, `cancelQueueBackfill`, `finishQueueBackfill`, `handleQueueBackfillMessage`, fetch RPC bridge (from T1.5), `syncQueueObservations`, `loadDerivedData` queue coverage/stats fetch into `queueService`.
- AC: unit tests using a fake Worker/bridge; cancel leaves saved days; storage errors recorded; single active backfill enforced.

#### T3.5 Extract actions + pure validation — M
- Move action handlers (settings change, rule toggle, stock form save/delete, radar filter apply/reset, search pick, diagnostics) into `src/app/actions.js` with DOM adapter helpers.
- Extract pure validation (`validateWatchlistDraft`, `validateStockFormInput`) into `src/domain/watchlistValidation.js`; test numeric parsing, duplicate symbols, P/E condition bounds, empty targets, symbol normalization.
- AC: validation has direct unit tests; handlers callable with fake DOM/store for logic tests where reasonable; behavior unchanged in E2E.

#### T3.6 Shrink `src/app.js` to composition root — M
- Wire store + services + actions + renderers; keep only bootstrap, subscriptions, view rendering dispatch and event binding.
- Replace direct module-global mutable state references with store calls.
- AC: `app.js` < ~400 lines; no business logic/jobs left in it; all gates + hermetic E2E pass; `grep` shows no remaining `window.__bourseApp` in non-gated code.

#### T3.7 Architecture boundary enforcement — S
- Configure lint `no-restricted-imports` per directory (rules in §2); add a test or script check that forbidden imports fail; document in AGENTS.md.
- AC: a deliberate forbidden import fails lint; CI enforces.

---

### Phase 4 — Type Safety & Static Analysis

#### T4.1 Incremental type checking (Decision D4) — L
- Add `typescript` devDependency, `tsconfig.json` (`allowJs`, `checkJs`, `noEmit`, `moduleResolution: "bundler"`, `target: ES2022`, `strict` where feasible), `npm run typecheck`.
- Add JSDoc typedefs for core shapes in `src/types.js`; annotate exported functions in `domain/`, `conditions/`, `utils/`, `db/`, `api.js`; fix findings.
- New modules from Phase 3 must type-check from creation.
- AC: `tsc --noEmit` passes with no `@ts-ignore` for covered paths; CI enforces. (UI/app files are covered progressively; any excluded files listed explicitly in tsconfig.)

#### T4.2 Lint hardening — S
- Add rules: no-floating-promises awareness for async handlers, consistent `eqeqeq`, no-implicit-globals, no-shadow where safe, `prefer-const`; allow Persian comments.
- AC: lint 0 errors, 0 warnings (or documented allowlist).

#### T4.3 Error observability for local app — S
- Add global `error`/`unhandledrejection` handlers that never crash the UI: show a non-blocking notice with Persian message + store last internal error for diagnostics panel.
- Audit all fire-and-forget async callsites in `app.js`/actions and attach catches or route through job runner.
- AC: deliberately rejected promise in dev produces notice, not blank screen; unit tests where feasible.

---

### Phase 5 — PWA Lifecycle & Multi-Tab

#### T5.1 Service worker update UX — M
- Remove unconditional `skipWaiting()` during install. App listens for `registration.waiting` (and `updatefound`), shows persistent banner: «نسخهٔ جدید آماده است — به‌روزرسانی». On confirm: post `SKIP_WAITING`, reload once on `controllerchange`.
- Trigger `registration.update()` on visibility return and at most hourly.
- AC: unit tests for update-state reducer; manual/e2e-verifiable flow documented; no reload loop; first install still activates immediately.

#### T5.2 Multi-tab single-writer coordination — L
- Implement `src/app/tabCoordinator.js`:
  - Leader election via Web Locks (`navigator.locks.request('bourse-pwa-leader', { ifAvailable: true })` held for page lifetime); BroadcastChannel `bourse-pwa` for takeover/state messages.
  - Non-leader tab opens a blocking overlay: «برنامه در تب دیگری باز است» with «استفاده در این تب» (request takeover) and «بستن». It must **not** open SQLite or start jobs.
  - Takeover handshake: follower requests; leader releases lock/yields and switches to blocked overlay; follower initializes DB and continues. On leader `pagehide`, lock releases and waiting tab can auto-acquire or show "ادامه" action.
  - Fallback when Web Locks missing: BroadcastChannel leader heartbeat with warning; if neither available, show one-time warning about multiple tabs.
- AC: unit tests for coordinator state machine with mocked locks/channel; hermetic E2E with two pages: second shows overlay, takeover swaps roles, watchlist data consistent after takeover; background jobs run only in leader.

#### T5.3 Diagnostics expansion — M
- `Repository.getDiagnostics()` (table row counts + DB size estimate if available) and state summary: app/build version (`__APP_VERSION__` via Vite define), schema version, SQLite version, storage mode, SW status (installed/waiting/controller/cache version), session/source/trade date, last successful jobs and error timestamps, total watchlist/catalog/queue rows.
- Extend diagnostics modal with a readable Persian section; copy-to-clipboard "diagnostic text" button (no external reporting).
- AC: repo diagnostics tested via node:sqlite adapter; modal renders values; no secrets; copy works.

---

### Phase 6 — Data Safety, Retention & Backup

#### T6.1 Migration v4: drop legacy `queue_history` — S
- Add migration `{ version: 4, sql: 'DROP TABLE IF EXISTS queue_history;' }` (only after v3 data migration is guaranteed). Update README schema list.
- AC: migration tests v0→v4 and v3→v4; fresh DB has no legacy table; queue tests unaffected.

#### T6.2 Cache retention/pruning — M
- Add `Repository.pruneCaches({ keepCodes, nowIso, queueKeepDates })`:
  - delete `price_history_cache`, `real_flow_cache`, `instrument_info_cache` rows not in watchlist and older than 30 days (constant in config);
  - prune `queue_daily_history` rows older than the 240 most recent trade dates present;
  - `daily_volume` stays at existing 120-day cap; `sector_pe_cache` retained.
- Run once per Tehran day after market bootstrap (job runner, non-blocking), never delete watchlist symbols' data.
- AC: node:sqlite tests cover keep/delete boundaries; job test verifies once-per-day guard; storage growth bounded.

#### T6.3 Backup & restore (watchlist/settings/rules) — L
- Export JSON file download: `{ format: 'bourse-pwa-backup', version: 1, exportedAt, watchlist, settings, ruleToggles }` system-generated (not a user-facing JSON editor).
- Import: file picker with validation (shape, numeric bounds via `normalizeSettingValue`, known rule ids, watchlist field validation, symbol normalization); preview counts; confirm; atomic batch transaction; options: merge (default: add/update by symbol, keep others) or replace watchlist (explicit checkbox).
- UI in مدیریت سهام: «پشتیبان‌گیری» / «بازیابی از فایل پشتیبان» with Persian errors; no localStorage.
- AC: unit tests for serialize/validate/merge pure helpers; repo batch test; hermetic E2E with downloaded file import restores watchlist/settings and survives reload; invalid files rejected without DB changes.

---

### Phase 7 — Performance & Accessibility

#### T7.1 Cache `Intl` formatters — S
- Memoize `Intl.NumberFormat`/`DateTimeFormat` instances in `utils/format.js` by option key; preserve exact output (Persian digits, isolation marks).
- AC: snapshot/format tests identical before/after; benchmark note showing reduced allocations (optional micro test counting formatter constructions via injectable factory).

#### T7.2 Render hot-path fixes — M
- Build sector label map once per radar render and pass to cards/search (fix per-card `sectorLabel` rebuilding map); avoid recomputing `applyRadarFilters` more than once per state change where trivial; ensure `renderDailyView` builds name map once (already) and doesn't recompute template-level heavy work per card.
- AC: unit tests for `buildSectorLabelMap` reuse; no behavior change in E2E; optional manual performance check on S10/low-end profile documented.

#### T7.3 Accessibility baseline — M
- Modals/sheet: focus trap, initial focus target, return focus to trigger on close, `inert` (or `aria-hidden` + tabindex handling) on background roots, Escape closes, `aria-labelledby` present; document title updates per view; polite live region announces view changes and job completion/errors.
- Ensure all icon buttons have accessible names, form errors associated (`aria-describedby`), switches/checkboxes labelled, touch targets ≥ 44px.
- Add `axe-core` devDependency and an E2E accessibility check: zero serious/critical violations on all 4 views + open modal + filter sheet (360 and 390px).
- AC: keyboard-only E2E scenario passes (open modal via Enter, tab cycles inside, Esc restores focus); axe checks pass; no visual regression.
- Optional (separate, approval): dark theme via `prefers-color-scheme` + `color-scheme` tokens; not part of baseline exit criteria.

#### T7.4 Bundle size budget — S
- Add `scripts/check-bundle.mjs`: report gzip sizes of JS/CSS/WASM/font assets; fail if JS gzip > 180 KB or CSS gzip > 45 KB (initial generous budgets; adjust via spec change). Run in build/CI.
- AC: script wired into CI; budget numbers documented in README.

---

### Phase 8 — Documentation, Security & DX

#### T8.1 Full README refresh (Persian) — M
- Update: architecture & file tree; DB schema v4 + retention policy; all scripts; Node version; test strategy (unit/DB/hermetic E2E/live smoke/coverage); SW content-hash/update UX; same-origin proxy caching behavior; multi-tab behavior; diagnostics; backup/restore; deployment headers/CSP example; known limitations; license/notices.
- AC: every statement verifiable against code; no stale counts/trees; cross-links to AGENTS.md and notices.

#### T8.2 `AGENTS.md` / contributor guide — S
- Commands (install/dev/build/test/lint/typecheck/e2e), architecture rules, how to add a rule/filter/setting, DB migration policy, test fixture policy, how to build production vs E2E hook, subagent file-ownership guidance, commit conventions.
- AC: a new contributor (or subagent) can run all gates from this file alone.

#### T8.3 Deployment/security notes — S
- Provide `deploy/_headers.example` (Netlify/Cloudflare) and GitHub Pages notes with recommended CSP (`default-src 'self'`; `connect-src 'self' https://cdn.tsetmc.com`; `style-src 'self' 'unsafe-inline'` due to inline width styles; `font-src 'self'`; `worker-src 'self'`; `img-src 'self' data:`) and explain adjustment when using a proxy URL. Update Vite `allowedHosts` guidance (dev-only risk note; keep `host: true` for LAN phone testing with warning).
- AC: example header file validated in docs; no CSP violations in E2E with header injection test (optional) or manual checkbox documented.

---

## 6. Decisions Needed at Approval

| ID | Decision | Recommendation |
|---|---|---|
| D1 | Project license | MIT (matches ecosystem and `wa-sqlite`) — owner must confirm |
| D2 | Lint/format stack | ESLint 9 flat + Prettier (type-aware lint friendly) |
| D3 | Node baseline | Node 24 LTS (enables built-in `node:sqlite` for real-SQLite tests; README says dev/tested on Node 24) |
| D4 | Type strategy | Incremental JSDoc + `checkJs` with TypeScript (`noEmit`); new extracted modules fully typed from creation; full `.ts` migration out of scope |
| D5 | Multi-tab policy | Single-writer leader with blocking takeover prompt (T5.2); no follower DB proxying in this baseline |
| D6 | Radar default days | Keep current behavior (`DEFAULT_RADAR_CHANGE_DAYS=16`); only unify computation function (T1.7) |
| D7 | Backup restore default | Merge by symbol + replace-watchlist checkbox (T6.3) |
| D8 | Extra devDependencies approved | `typescript`, ESLint + Prettier (+ plugins), `@vitest/coverage-v8`, `axe-core`; no runtime deps |

---

## 7. Milestones & Exit Criteria

### M0 — Safe baseline (Phases 0–1)
- Git repo + CI + lint/format + typecheck baseline; license/notices; README contradictions fixed.
- T1.1–T1.8 closed with unit tests for each bug fix.
- **Exit:** CI green; production build contains no test hook; SW generator tests pass; API client tests pass.

### M1 — Trustworthy verification (Phase 2)
- Node `node:sqlite` repository/migration tests; hermetic E2E runner with frozen fixtures + scenario modules; coverage reporting.
- **Exit:** `npm run test:e2e` passes with browser network blocked; CI runs full suite in < 15 min; coverage thresholds enforced.

### M2 — Maintainable core (Phases 3–4)
- `app.js` < ~400 lines; store + services + jobRunner + actions extracted and tested; boundaries linted; typecheck covers pure + new app modules.
- **Exit:** no behavior drift in hermetic E2E; unit tests cover session/market/closing retry/jobs with fakes; lint/typecheck clean.

### M3 — Hardened PWA (Phases 5–7)
- SW update UX; content-hash versioning; single-writer multi-tab with takeover; diagnostics expansion; migration v4 + cache retention; backup/restore; formatter/render performance fixes; accessibility baseline with axe + keyboard scenarios; bundle budget.
- **Exit:** multi-tab E2E passes; axe zero serious/critical; backup round-trip E2E passes; all gates green.

### M4 — Documentation & final review (Phase 8 + W5)
- README/AGENTS/deployment docs complete; independent reviewer/security/a11y/test-quality subagent audits resolved.
- **Final baseline definition of done:**
  - CI green on main; hermetic E2E deterministic; coverage thresholds met.
  - No open P0 findings from the review (estimated flag, dead code, SW proxy cache, content-hash version, 429 retry, worker bypass, board key, N-day unification, debug hook).
  - `app.js` thin; services tested; architecture rules enforced.
  - Multi-tab safe, SW update UX, diagnostics, backup/restore, retention, a11y baseline, size budget.
  - Git history with reviewable commits, LICENSE, third-party notices, accurate Persian README + AGENTS.md.
  - Production build excludes test hooks and contains all license files.

---

## 8. Traceability: Review Finding → Task

| Review finding | Task(s) |
|---|---|
| `estimated: true` always; legal values omitted today | T1.1 |
| `getNextMarketOpen` dead code; unused helpers | T1.2 |
| Board alternate key inconsistency | T1.3 |
| 429 not retried; API untested | T1.4 |
| Backfill worker bypasses rate limiter/retry | T1.5 |
| SW content-hash version (size only) | T1.6 |
| SW caches same-origin API/proxy cache-first | T1.6 |
| Divergent N-day change logic | T1.7 |
| `window.__bourseApp` exposed in production | T1.8 |
| DB/repository/migrations/worker untested | T2.1, T1.5 |
| E2E live-dependent, Windows-path hardcoded | T2.3, T2.4, T2.5 |
| No coverage thresholds / lint / typecheck / CI | T0.4, T0.5, T2.6, T4.1 |
| 3,060-line `app.js` monolith, magic backoffs | T2.2, T3.1–T3.7 |
| Multi-tab SQLite concurrency risk | T5.2 |
| SW update UX missing / auto skipWaiting | T5.1 |
| Diagnostics shallow | T5.3 |
| Legacy `queue_history` table, unbounded caches | T6.1, T6.2 |
| No backup/restore despite iOS eviction risk | T6.3 |
| Intl formatter allocation per call | T7.1 |
| Per-card sector label map rebuild | T7.2 |
| Focus trap/return, inert, a11y checks | T7.3 |
| Bundle budget absent | T7.4 |
| README drift; no AGENTS/CI/license/notices | T0.3, T0.6, T8.1–T8.3 |
| No CSP/deployment guidance; `allowedHosts: true` | T8.3 |
| No project license; wa-sqlite notice missing in dist | T0.3 |
| Runtime API base config only via source edit | T8.1 (document `VITE_API_BASE_URL`, implement in T1.4 config) |

---

## 9. Verification Gates (must pass at every milestone)

```bash
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run test:coverage
npm run build
npm run test:e2e          # hermetic; browser network blocked
npm run size              # bundle budget
```

Additional gates:
- Production build hook check: `grep -r "__bourseApp" dist` must be empty (or no matches depending on test hook name).
- `dist/licenses/` contains Vazirmatn OFL and wa-sqlite MIT.
- Optional, not blocking CI: `npm run test:e2e:live` against real TSETMC (manual/pre-release).
- Optional, manual: real-device checklist on Android Chrome + iOS Safari (existing README checklist) after M3.

---

## 10. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| app.js extraction changes subtle session/staleness behavior | Regressions in daily display | Extract incrementally; fakes-based tests for each flow + hermetic E2E before/after each merge; keep UI messages identical |
| Hermetic fixtures drift from real API | False confidence | Document fixture provenance; keep opt-in live smoke; add "live smoke passed" note to release checklist |
| Multi-tab blocking UX annoys users | Confusion | Clear Persian copy, one-click takeover, auto-continue on leader close, documented behavior |
| `node:sqlite` requires newer Node | Dev environment mismatch | Decision D3; if owner insists Node 20, switch test adapter to a dev-only SQLite library (approval needed) |
| Worker RPC bridge adds latency/complexity | Backfill slower | Requests are already sequential; queue latency negligible; cancellation semantics tested |
| Backup/restore conflicts with "no JSON editor" constraint | Spec misunderstanding | It is a system-generated backup file with file picker, not a JSON editor; explicitly stated in T6.3 |
| A11y focus-trap code bugs | Keyboard trap | Dedicated keydown handler + keyboard E2E scenario + axe |

---

## 11. Approval Checklist

Please confirm before implementation starts:
- [ ] Decision D1 (license) — MIT or other
- [ ] Decision D2 (lint/format) — ESLint + Prettier
- [ ] Decision D3 (Node 24 baseline)
- [ ] Decision D4 (JSDoc + checkJs incremental typing)
- [ ] Decision D5 (single-writer multi-tab with takeover prompt)
- [ ] Decision D6 (keep radar default days behavior)
- [ ] Decision D7 (backup restore semantics)
- [ ] Decision D8 (devDependencies list; no runtime deps)
- [ ] Scope acceptance: no framework change, no visual redesign, no new runtime deps
- [ ] Subagent execution model approved (wave plan in §4)
- [ ] Milestones M0–M4 exit criteria accepted
