import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness } from './helpers/appHarness.js';
import { ACTIVE_STOCKS, TRADING_DATES } from './e2e/fixtures/index.js';

let harnesses = [];

async function harness() {
  const h = await createHarness({ now: new Date('2026-12-23T06:30:00.000Z') });
  harnesses.push(h);
  return h;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T06:30:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  for (const h of harnesses) {
    try {
      await h.db.close();
    } catch {
      // ignore
    }
  }
  harnesses = [];
});

describe('maintenance cache retention job', () => {
  it('prunes caches once per Tehran day, protects watchlist symbols and stores a meta snapshot', async () => {
    const h = await harness();
    const ford = ACTIVE_STOCKS[0];
    h.state.watchlist = [
      {
        id: 1,
        symbol: ford.symbol,
        ins_code: ford.insCode,
        name: ford.name,
        buy_price: null,
        sale_price: null,
        note: '',
        pe_cond_dir: null,
        pe_cond_pct: null,
      },
    ];
    const oldIso = '2026-10-01T00:00:00.000Z';
    await h.repo.setPriceHistoryCache(ford.insCode, [{ date: 1, close: 10 }]);
    await h.repo.setPriceHistoryCache('old-other', [{ date: 1, close: 10 }]);
    await h.repo.setPriceHistoryCache('new-other', [{ date: 1, close: 10 }]);
    await h.db.run("UPDATE price_history_cache SET updated_at = ? WHERE ins_code IN (?, 'old-other')", [
      oldIso,
      ford.insCode,
    ]);
    await h.db.run("UPDATE price_history_cache SET updated_at = ? WHERE ins_code = 'new-other'", [
      new Date().toISOString(),
    ]);
    await h.repo.setInstrumentInfoCache('old-info', { symbol: 'x' });
    await h.db.run("UPDATE instrument_info_cache SET updated_at = ? WHERE ins_code = 'old-info'", [oldIso]);
    for (let index = 0; index < 250; index += 1) {
      await h.repo.saveQueueHistoricalDay({
        insCode: 'x',
        tradeDate: 20250101 + index,
        buyPeak: index,
        buyEpisodes: 1,
        fetchedAt: oldIso,
      });
    }

    const first = await h.services.maintenance.runCacheRetention();
    expect(first).toMatchObject({ ok: true, value: { skipped: false } });
    expect(first.value.result).toMatchObject({
      priceHistory: 1,
      flowCache: 0,
      instrumentInfo: 1,
      queueRows: 10,
    });
    expect(await h.repo.getPriceHistoryCache(ford.insCode)).not.toBeNull();
    expect(await h.repo.getPriceHistoryCache('old-other')).toBeNull();
    expect(await h.repo.getPriceHistoryCache('new-other')).not.toBeNull();
    const meta = await h.repo.getSnapshot('cache_retention_meta');
    expect(meta.data).toMatchObject({ lastRunDate: 20261223 });
    const queueCount = await h.db.query('SELECT COUNT(*) AS c FROM queue_daily_history');
    expect(queueCount[0].c).toBe(240);

    // Same Tehran day: guard skips.
    const second = await h.services.maintenance.runCacheRetention();
    expect(second.value).toMatchObject({ skipped: true, date: 20261223 });

    // Next Tehran day: runs again.
    vi.setSystemTime(new Date('2026-12-24T06:30:00.000Z'));
    await h.repo.setPriceHistoryCache('newer-other', [{ date: 1, close: 10 }]);
    await h.db.run("UPDATE price_history_cache SET updated_at = ? WHERE ins_code = 'newer-other'", [oldIso]);
    const third = await h.services.maintenance.runCacheRetention();
    expect(third.value).toMatchObject({ skipped: false, date: 20261224 });
    expect(third.value.result.priceHistory).toBe(1);
    expect((await h.repo.getSnapshot('cache_retention_meta')).data.lastRunDate).toBe(20261224);
    expect(TRADING_DATES.length).toBeGreaterThan(0);
  });

  it('uses stock insCode from the snapshot map even when watchlist ins_code is missing', async () => {
    const h = await harness();
    const ford = ACTIVE_STOCKS[0];
    h.services.core.setStocks([
      {
        insCode: ford.insCode,
        symbol: ford.symbol,
        name: ford.name,
      },
    ]);
    h.state.watchlist = [{ id: 1, symbol: ford.symbol, ins_code: null, name: ford.name }];
    const oldIso = '2026-10-01T00:00:00.000Z';
    await h.repo.setPriceHistoryCache(ford.insCode, [{ date: 1, close: 10 }]);
    await h.db.run('UPDATE price_history_cache SET updated_at = ? WHERE ins_code = ?', [
      oldIso,
      ford.insCode,
    ]);
    const result = await h.services.maintenance.runCacheRetention();
    expect(result.value.result.priceHistory).toBe(0);
    expect(await h.repo.getPriceHistoryCache(ford.insCode)).not.toBeNull();
  });

  it('skips when no repository is available', async () => {
    const h = await harness();
    h.state.repo = null;
    const result = await h.services.maintenance.runCacheRetention();
    expect(result.value).toMatchObject({ skipped: true, reason: 'no-repo' });
  });
});
