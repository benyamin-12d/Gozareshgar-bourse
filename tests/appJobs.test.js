import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness } from './helpers/appHarness.js';
import { ACTIVE_STOCKS, REFERENCE_DATE, TRADING_DATES, marketWatchPayload } from './e2e/fixtures/index.js';
import { normalizeMarketWatch } from '../src/domain/normalize.js';

let harnesses = [];

async function harness(options) {
  const h = await createHarness(options);
  harnesses.push(h);
  return h;
}

function activeStocksFixture() {
  return normalizeMarketWatch(marketWatchPayload()).stocks;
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

function watchlistRow(stock, extra = {}) {
  return {
    id: 1,
    symbol: stock.symbol,
    ins_code: stock.insCode,
    name: stock.name,
    buy_price: null,
    sale_price: null,
    note: '',
    pe_cond_dir: null,
    pe_cond_pct: null,
    ...extra,
  };
}

describe('sector job', () => {
  it('fetches sector P/E per sector, applies median fallback and throttles repeat runs', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    const job = h.services.sector.kickSectorJob({ force: true });
    await job;
    expect(h.state.sectorCache.size).toBe(3);
    expect(h.state.sectorCache.get('27')).toMatchObject({ sector_pe: 7.5, source: 'direct' });
    expect(h.state.sectorCache.get('41')).toMatchObject({ sector_pe: 10, source: 'direct' });
    expect(h.state.sectorCache.get('33')).toMatchObject({ sector_pe: 13, source: 'median' });
    expect(h.state.sectorRefresh.running).toBe(false);
    expect(h.state.derivedErrors.sectors).toBeNull();
    expect(h.state.jobs.sectors).toBeNull();
    const callsAfterFirst = h.calls.length;
    expect(callsAfterFirst).toBe(3);
    expect(h.calls.filter((url) => url.includes('/Instrument/GetInstrumentInfo/'))).toHaveLength(3);

    await h.services.sector.kickSectorJob({ force: false });
    expect(h.calls.length).toBe(callsAfterFirst);
    expect(h.state.sectorCache.get('33').sector_pe).toBe(13);
  });
});

describe('volume job', () => {
  it('builds daily volume/close history and refreshes volume map', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES.slice(0, 12);
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.settings.volume_avg_days = 3;
    await h.services.volume.kickVolumeJob({ force: true });
    expect(h.state.volumeMap.size).toBe(15);
    expect(h.state.closeMap.size).toBe(15);
    expect(h.state.volumeMeta).toMatchObject({ refDate: REFERENCE_DATE, targetDays: 3, builtDays: 3 });
    expect(h.state.volumeMeta.dates).toHaveLength(3);
    expect(h.state.volumeFailedAt).toBe(0);
    expect(h.state.derivedErrors.volumes).toBeNull();
    expect(h.state.volumeBuild.running).toBe(false);
    expect(h.state.jobs.volumes).toBeNull();
    const dailyCalls = h.calls.filter((url) => url.includes('/GetInstrmentsHistoryInDay/'));
    expect(dailyCalls).toHaveLength(3);
    for (const stat of h.state.volumeMap.values()) {
      expect(stat.avgVolume).toBeGreaterThan(0);
      expect(stat.days).toBeGreaterThan(0);
    }
    const storedDates = await h.repo.getDailyVolumeDates();
    expect(storedDates.length).toBeGreaterThanOrEqual(3);
  });

  it('reports failure through derivedErrors and records cooldown', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES.slice(0, 4);
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.settings.volume_avg_days = 3;
    // All daily history requests fail -> job rejects and sets backoff.
    h.api.getDailyMarketHistory = async () => {
      throw new Error('network down');
    };
    await h.services.volume.kickVolumeJob({ force: true });
    expect(h.state.derivedErrors.volumes).toBeTruthy();
    expect(h.state.volumeFailedAt).toBeGreaterThan(0);
    expect(h.state.jobs.volumes).toBeNull();
    expect(h.state.volumeBuild.running).toBe(false);
  });
});

describe('watchlist job', () => {
  it('fetches instrument info, flow and recomputes report', async () => {
    const h = await harness();
    h.state.ready = true;
    h.state.liveOpen = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES;
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    const ford = ACTIVE_STOCKS[0];
    h.state.watchlist = [watchlistRow(ford, { buy_price: 5800, sale_price: 6350 })];

    await h.services.watchlist.kickWatchlistJob({ force: true });
    expect(h.state.watchlistJob.running).toBe(false);
    expect(h.state.watchlistJob.error).toBeNull();
    expect(h.state.instrumentInfo.get(ford.insCode)).toMatchObject({ sectorCode: '27', sectorPE: 7.5 });
    expect(h.state.flowCache.get(ford.insCode).tradeDate).toBe(REFERENCE_DATE);
    expect(h.state.sectorCache.get('27')).toMatchObject({ sector_pe: 7.5, source: 'direct' });
    expect(h.state.report.items[0].stock.symbol).toBe('فولاد');
    expect(h.state.report.alerts.some((alert) => alert.id === 'near_sale_below')).toBe(true);
    expect(h.calls.some((url) => url.includes(`/Instrument/GetInstrumentInfo/${ford.insCode}`))).toBe(true);
    expect(h.calls.some((url) => url.includes(`/ClientType/GetClientTypeHistory/${ford.insCode}`))).toBe(
      true,
    );
    expect(h.calls.some((url) => url.includes(`/ClientType/GetClientType/${ford.insCode}/1/0`))).toBe(true);
    expect(h.state.jobs.watchlist).toBeNull();
  });

  it('fetches price history when targets are missing', async () => {
    const h = await harness();
    h.state.ready = true;
    h.state.liveOpen = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES;
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    const ford = ACTIVE_STOCKS[0];
    h.state.watchlist = [watchlistRow(ford)];
    await h.services.watchlist.kickWatchlistJob({ force: true });
    expect(h.state.priceCache.get(ford.insCode)?.rows?.length).toBeGreaterThan(0);
    expect(
      h.calls.some((url) => url.includes(`/ClosingPrice/GetClosingPriceDailyList/${ford.insCode}/0`)),
    ).toBe(true);
  });
});

describe('catalog job', () => {
  it('scans halted instruments, enriches catalog and adds extras to display', async () => {
    const h = await harness();
    h.state.ready = true;
    h.state.liveOpen = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.activeDisplay = {
      tradeDate: REFERENCE_DATE,
      capturedAt: '2026-12-23T06:30:00.000Z',
      fetchedAt: '2026-12-23T06:30:00.000Z',
      stocks: activeStocksFixture(),
      totalInstruments: 15,
      source: 'live',
      isLive: true,
      isPartial: false,
      isStale: false,
    };
    const job = h.services.catalog.kickCatalogJob({ force: true });
    await vi.advanceTimersByTimeAsync(900);
    await job;
    expect(h.state.catalogMeta.scannedAt).toBeTruthy();
    expect(h.state.catalogMeta.version).toBeGreaterThanOrEqual(2);
    expect(h.state.instrumentCatalog.size).toBe(17);
    const kavan = h.state.instrumentCatalog.get('55555555555555551');
    const vafirouzeh = h.state.instrumentCatalog.get('55555555555555552');
    expect(kavan).toMatchObject({ symbol: 'کاوان', halted: true });
    expect(vafirouzeh).toMatchObject({ symbol: 'وفیروزه', halted: true });
    expect(h.state.stocks).toHaveLength(17);
    expect(h.state.stocks.filter((stock) => stock.halted)).toHaveLength(2);
    expect(h.state.jobs.catalog).toBeNull();
    const snapshot = await h.repo.getSnapshot('instrument_catalog');
    expect(snapshot.data.items).toHaveLength(17);
    expect(h.calls.some((url) => url.includes('/MarketData/GetInstrumentStateTop/'))).toBe(true);
    expect(
      h.calls.some((url) => url.includes('/ClosingPrice/GetClosingPriceDailyList/55555555555555551/')),
    ).toBe(true);

    // Repeat same day without force is a no-op.
    const callsBefore = h.calls.length;
    await h.services.catalog.kickCatalogJob({ force: false });
    expect(h.calls.length).toBe(callsBefore);
  });
});
