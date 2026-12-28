# E2E Fixtures

Deterministic, sanitized TSETMC response fixtures used by the hermetic E2E suite and normalizer tests.

- **Provenance:** shapes and field names follow real TSETMC responses; all names, symbols, instrument ids, prices and volumes are synthetic/sanitized. No live data is required.
- **Universe:** 15 ordinary active stocks across 3 sectors (codes 27, 33, 41) + 4 excluded rows (fund, right, TAL-board, commodity) + 2 halted ordinary symbols (`کاوان`, `وفیروزه`). Sector 33 intentionally has `sectorPE=0` to exercise median fallback.
- **Reference date:** `20261223` (2026-12-23, Tehran). Trading dates are generated backwards skipping Thursday/Friday.
- **Server state:** the E2E runner chooses `marketOverview` variant (`open`, `closed`, `pre`, `staleClosed`), complete/incomplete daily history, valid/invalid closing info, 429-once mode, etc.

## Updating fixtures

1. Keep fixtures deterministic (no `Date.now()`/`Math.random()`).
2. If you add a stock, update `universe.js`; daily, client-type and queue fixtures derive from it.
3. Run `npx vitest run tests/fixtures.test.js` to confirm every normalizer parses them without errors.
4. Keep `tests/e2e/fixtures/README.md` and the test hook docs in sync.
