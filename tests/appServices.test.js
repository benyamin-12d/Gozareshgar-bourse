import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, makeFakeWorkerFactory } from './helpers/appHarness.js';
import {
  ACTIVE_STOCKS,
  REFERENCE_DATE,
  TRADING_DATES,
  indexHistoryPayload,
  marketWatchPayload,
} from './e2e/fixtures/index.js';
import { normalizeMarketWatch } from '../src/domain/normalize.js';

let harnesses = [];

async function harness(options) {
  const h = await createHarness(options);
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

function activeStocksFixture() {
  return normalizeMarketWatch(marketWatchPayload()).stocks;
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function liveSessionAt(date) {
  const stocks = activeStocksFixture();
  return {
    tradeDate: date,
    capturedAt: '2026-12-22T07:00:00.000Z',
    fetchedAt: '2026-12-22T07:00:00.000Z',
    stocks,
    totalInstruments: stocks.length,
  };
}

describe('market/session services', () => {
  it('refreshes live market from open-market fixtures', async () => {
    const h = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    await h.services.market.refreshMarket({ manual: false, reason: 'boot' });
    expect(h.state.sessionInfo).toMatchObject({
      isLive: true,
      source: 'live',
      tradeDate: REFERENCE_DATE,
    });
    expect(h.state.liveSession.stocks).toHaveLength(15);
    expect(h.state.stocks).toHaveLength(15);
    expect(h.state.liveOpen).toBe(true);
    expect(h.state.marketStatus.isOpen).toBe(true);
    expect(h.state.marketError).toBeNull();
    expect(h.calls.some((url) => url.includes('/MarketData/GetMarketOverview/'))).toBe(true);
    expect(h.calls.some((url) => url.includes('/ClosingPrice/GetMarketWatch'))).toBe(true);
    expect(h.calls.some((url) => url.includes('/Index/GetIndexB2History/'))).toBe(true);
    expect(h.state.jobs.market).toBeNull();
    expect(h.state.jobs.tradingDates).toBeNull();
  });

  it('loads official daily session on closed market', async () => {
    vi.setSystemTime(new Date('2026-12-23T13:15:00.000Z'));
    const h = await harness({
      now: new Date('2026-12-23T13:15:00.000Z'),
      server: { overview: 'closed', dailyMode: 'complete' },
    });
    await h.services.market.refreshMarket();
    expect(h.state.liveOpen).toBe(false);
    expect(h.state.dailySession).toMatchObject({ tradeDate: REFERENCE_DATE, complete: true });
    expect(h.state.sessionInfo).toMatchObject({
      isLive: false,
      source: 'daily',
      tradeDate: REFERENCE_DATE,
    });
    expect(h.state.stocks).toHaveLength(15);
    expect(h.calls.some((url) => url.includes('/GetInstrmentsHistoryInDay/20261223'))).toBe(true);
    expect(h.calls.some((url) => url.includes('/GetMarketWatch'))).toBe(true);
  });

  it('falls back to closing info when the official daily file is incomplete', async () => {
    vi.setSystemTime(new Date('2026-12-23T13:15:00.000Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness({
      now: new Date('2026-12-23T13:15:00.000Z'),
      server: { overview: 'closed', dailyMode: 'incomplete', closingInfoMode: 'valid' },
    });
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    const row = await h.repo.saveWatchlistItem({
      symbol: bank.symbol,
      ins_code: bank.insCode,
      name: bank.name,
      buy_price: 1000,
      sale_price: 1100,
      note: '',
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
    h.state.watchlist = [row];

    await h.services.market.refreshMarket();
    expect(h.state.sessionInfo.source).toBe('closing_info');
    expect(h.state.sessionInfo.tradeDate).toBe(REFERENCE_DATE);
    expect(h.state.sessionInfo.closingInfo).toMatchObject({ count: 1, date: REFERENCE_DATE });
    expect(h.state.closingSession.stocks).toHaveLength(1);
    const stock = h.state.stocks.find((item) => item.insCode === bank.insCode);
    expect(stock).toMatchObject({ priceClose: 1040, closingInfoApplied: true });
    expect(h.calls.some((url) => url.includes(`/GetClosingPriceInfo/${bank.insCode}`))).toBe(true);
    expect(h.state.dailyRetry).toMatchObject({ date: REFERENCE_DATE, attempts: 0 });
    warn.mockRestore();
  });

  it('resolves stale zero-activity overview date to the actual daily session', async () => {
    vi.setSystemTime(new Date('2026-12-24T13:15:00.000Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness({
      now: new Date('2026-12-24T13:15:00.000Z'),
      server: { overview: 'staleClosed', dailyMode: 'complete', hiddenDailyDates: [20261224] },
    });
    await h.services.market.refreshMarket();
    expect(h.state.dailySession.tradeDate).toBe(REFERENCE_DATE);
    expect(h.state.sessionInfo).toMatchObject({
      source: 'daily',
      tradeDate: REFERENCE_DATE,
      isStale: false,
      isLive: false,
    });
    expect(h.state.marketIndex.tradeDate).toBe(20261224);
    expect(h.calls.some((url) => url.includes('/GetInstrmentsHistoryInDay/20261224'))).toBe(true);
    expect(h.calls.some((url) => url.includes('/GetInstrmentsHistoryInDay/20261223'))).toBe(true);
    warn.mockRestore();
  });

  it('schedules daily retry on failure and clears it after a successful retry', async () => {
    vi.setSystemTime(new Date('2026-12-23T13:15:00.000Z'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness({
      now: new Date('2026-12-23T13:15:00.000Z'),
      server: { overview: 'closed', dailyMode: 'complete', hiddenDailyDates: [20261223] },
    });
    await h.services.market.refreshMarket();
    expect(h.state.sessionInfo.source).toBe('daily');
    expect(h.state.sessionInfo.tradeDate).toBe(20261222);
    expect(h.state.sessionInfo.isStale).toBe(true);
    expect(h.state.dailyRetry).toMatchObject({ date: 20261223, attempts: 0 });
    const firstNextAt = h.state.dailyRetry.nextAt;
    expect(firstNextAt).toBe(Date.now() + 5 * 60 * 1000);

    // Not yet due.
    h.state.ready = true;
    h.services.session.maybeRetryOfficialDaily();
    expect(h.state.jobs.dailyRetry).toBeFalsy();

    // Due, but the file is still missing -> next attempt scheduled with a longer delay.
    vi.setSystemTime(new Date(firstNextAt + 1000));
    h.services.session.maybeRetryOfficialDaily();
    await h.state.jobs.dailyRetry;
    expect(h.state.dailyRetry).toMatchObject({ date: 20261223, attempts: 1 });
    expect(h.state.dailyRetry.nextAt).toBe(Date.now() + 10 * 60 * 1000);
    expect(h.state.sessionInfo.tradeDate).toBe(20261222);

    // Publish the official file and advance to the second retry.
    h.server.hiddenDailyDates.length = 0;
    const secondNextAt = h.state.dailyRetry.nextAt;
    vi.setSystemTime(new Date(secondNextAt + 1000));
    h.services.session.maybeRetryOfficialDaily();
    await h.state.jobs.dailyRetry;
    expect(h.state.dailyRetry).toBeNull();
    expect(h.state.dailySession).toMatchObject({ tradeDate: 20261223, complete: true });
    expect(h.state.sessionInfo).toMatchObject({
      source: 'daily',
      tradeDate: 20261223,
      isStale: false,
    });
    warn.mockRestore();
  });

  it('loads cached snapshots and watchlist offline without network calls', async () => {
    const h = await harness({ isOnline: () => false });
    const live = liveSessionAt(REFERENCE_DATE);
    await h.repo.setSnapshot('live_session_snapshot', live);
    await h.repo.saveWatchlistItem({
      symbol: 'فولاد',
      ins_code: ACTIVE_STOCKS[0].insCode,
      name: ACTIVE_STOCKS[0].name,
      buy_price: 5800,
      sale_price: 6350,
      note: '',
      pe_cond_dir: 'expensive',
      pe_cond_pct: 10,
    });
    await h.services.session.loadLocalState();
    expect(h.state.liveSession.tradeDate).toBe(REFERENCE_DATE);
    expect(h.state.stocks).toHaveLength(15);
    expect(h.state.watchlist).toHaveLength(1);
    expect(h.state.watchlist[0].ins_code).toBe(ACTIVE_STOCKS[0].insCode);
    expect(h.state.report.items[0].stock.symbol).toBe('فولاد');
    expect(h.calls).toHaveLength(0);
    expect(h.state.sessionInfo).toMatchObject({
      source: 'live',
      tradeDate: REFERENCE_DATE,
      isLive: false,
      isPartial: true,
    });
  });

  it('falls back to cached trading dates when refresh fails, and rejects without cache', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness({ apiOptions: { failIndex: () => true } });
    h.state.tradingDates = [20261222, 20261221];
    const dates = await h.services.session.ensureTradingDates({ force: true });
    expect(dates).toEqual([20261222, 20261221]);
    expect(h.state.tradingDates).toEqual([20261222, 20261221]);
    expect(h.state.jobs.tradingDates).toBeNull();

    h.state.tradingDates = [];
    await expect(h.services.session.ensureTradingDates({ force: true })).rejects.toThrow();
    expect(h.state.jobs.tradingDates).toBeNull();
    warn.mockRestore();
  });

  it('refreshes trading dates successfully and persists them', async () => {
    const h = await harness();
    const dates = await h.services.session.ensureTradingDates({ force: true });
    expect(dates[0]).toBe(REFERENCE_DATE);
    expect(dates.length).toBe(120);
    const snapshot = await h.repo.getSnapshot('trading_dates');
    expect(snapshot.data.dates).toEqual(dates);
    expect(h.state.tradingDatesUpdatedAt).toBeTruthy();
    expect(indexHistoryPayload().indexB2.length).toBeGreaterThanOrEqual(dates.length);
  });
});

describe('queue backfill service', () => {
  it('runs RPC through the API queue, records storage errors, enforces single job and keeps saved days on cancel', async () => {
    const fake = makeFakeWorkerFactory();
    const h = await harness({ createWorker: fake.factory });
    h.state.ready = true;
    h.state.stocks = activeStocksFixture();
    h.state.tradingDates = TRADING_DATES;
    h.state.sessionInfo = { tradeDate: REFERENCE_DATE };
    h.state.settings.queue_history_days = 30;

    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    const startPromise = h.services.queue.startQueueBackfill(bank.insCode);
    await startPromise;
    expect(fake.workers).toHaveLength(1);
    const worker = fake.workers[0];
    expect(h.state.queueBackfill).toMatchObject({
      insCode: bank.insCode,
      symbol: 'وبملت',
      running: true,
      total: 30,
      done: 0,
      failed: 0,
    });
    const started = worker.sent[0];
    expect(started.type).toBe('backfill');
    expect(started.items).toHaveLength(30);
    expect(started.items[0].thresholdUrl).toContain('/MarketData/GetStaticThreshold/');
    expect(started.items[0].historyUrl).toContain('/BestLimits/');
    const jobId = started.jobId;

    // Single active job: a second start is ignored.
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(fake.workers).toHaveLength(1);
    expect(h.state.queueBackfill.jobId).toBe(jobId);

    // RPC success path.
    worker.emit({ type: 'fetch', requestId: 'r1', url: started.items[0].thresholdUrl, timeoutMs: 1000 });
    await flushMicrotasks();
    const successReply = worker.sent.find((message) => message.requestId === 'r1');
    expect(successReply).toMatchObject({ type: 'fetchResult', ok: true });
    expect(successReply.payload.staticThreshold.length).toBeGreaterThan(0);

    // RPC error path (unknown endpoint -> 404 from fixture server, MAX_RETRIES=0).
    worker.emit({ type: 'fetch', requestId: 'r2', url: 'https://fixture.test/api/unknown', timeoutMs: 1000 });
    await flushMicrotasks();
    const errorReply = worker.sent.find((message) => message.requestId === 'r2');
    expect(errorReply).toMatchObject({ type: 'fetchResult', ok: false });
    expect(errorReply.error.message).toBeTruthy();

    // Day message saves the day.
    worker.emit({
      type: 'day',
      jobId,
      date: 20261222,
      ok: true,
      buyPeak: 1200,
      sellPeak: 0,
      buyEpisodes: 2,
      sellEpisodes: 0,
    });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill.done).toBe(1);
    const savedRows = await h.db.query(
      'SELECT * FROM queue_daily_history WHERE ins_code = ? AND trade_date = ?',
      [bank.insCode, 20261222],
    );
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0]).toMatchObject({ buy_peak: 1200, buy_episodes: 2, source: 'historical' });

    // Storage error is recorded with a Persian message.
    const originalSave = h.repo.saveQueueHistoricalDay.bind(h.repo);
    h.repo.saveQueueHistoricalDay = async () => {
      throw new Error('quota exceeded');
    };
    worker.emit({
      type: 'day',
      jobId,
      date: 20261221,
      ok: true,
      buyPeak: 10,
      sellPeak: 0,
      buyEpisodes: 1,
      sellEpisodes: 0,
    });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill.failed).toBe(1);
    expect(h.state.queueBackfill.errors[0]).toContain('فضای مرورگر');
    h.repo.saveQueueHistoricalDay = originalSave;

    // Cancellation keeps already saved days and ignores late RPCs.
    h.services.queue.cancelQueueBackfill();
    await h.state.queueBackfillChain;
    expect(worker.terminated).toBe(true);
    expect(h.state.queueBackfill).toBeNull();
    const rowsAfterCancel = await h.db.query(
      'SELECT COUNT(*) AS c FROM queue_daily_history WHERE ins_code = ?',
      [bank.insCode],
    );
    expect(rowsAfterCancel[0].c).toBe(1);
    const messageCount = worker.sent.length;
    worker.emit({ type: 'fetch', requestId: 'late', url: started.items[0].thresholdUrl, timeoutMs: 1000 });
    await flushMicrotasks();
    expect(worker.sent.length).toBe(messageCount);
  });

  it('syncs live queue observations for watchlist stocks', async () => {
    const h = await harness();
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    const bankStock = activeStocksFixture().find((stock) => stock.insCode === bank.insCode);
    h.state.stocks = activeStocksFixture();
    h.state.instrumentInfo.set(bank.insCode, {
      insCode: bank.insCode,
      sectorCode: '41',
      maxAllowed: 1050,
      minAllowed: 950,
    });
    h.state.sessionInfo = { tradeDate: REFERENCE_DATE };
    await h.services.queue.syncQueueObservations([{ stock: bankStock }]);
    const rows = await h.db.query('SELECT * FROM queue_daily_history WHERE ins_code = ?', [bank.insCode]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trade_date: REFERENCE_DATE, buy_peak: 3_800_000, source: 'live' });
  });
});

describe('derived data and recompute', () => {
  it('computes report and radar from local caches', async () => {
    const h = await harness();
    h.services.core.setStocks(activeStocksFixture());
    const stocks = h.state.stocks;
    h.state.watchlist = [
      {
        id: 1,
        symbol: 'فولاد',
        ins_code: stocks[0].insCode,
        name: stocks[0].name,
        buy_price: 5800,
        sale_price: 6350,
        note: '',
        pe_cond_dir: null,
        pe_cond_pct: null,
      },
    ];
    h.state.instrumentInfo.set(stocks[0].insCode, {
      insCode: stocks[0].insCode,
      sectorCode: '27',
      sectorPE: 7.5,
      maxAllowed: 6027,
      minAllowed: 5453,
    });
    h.state.sectorCache.set('27', {
      sector_code: '27',
      sector_name: 'فلزات',
      sector_pe: 7.5,
      source: 'direct',
    });
    h.state.view = 'radar';
    h.services.recompute.recomputeAll();
    expect(h.state.report.items).toHaveLength(1);
    expect(h.state.report.items[0].stock.symbol).toBe('فولاد');
    expect(h.state.report.alerts.some((alert) => alert.id === 'near_sale_below')).toBe(true);
    expect(h.state.radarBase).toHaveLength(15);
    expect(h.state.radarDirty).toBe(false);
  });

  it('recomputes radar lazily when not on radar view', async () => {
    const h = await harness();
    h.services.core.setStocks(activeStocksFixture());
    h.state.view = 'daily';
    h.state.radarBase = [{ symbol: 'قدیمی' }];
    h.services.recompute.recomputeAll();
    expect(h.state.radarDirty).toBe(true);
    expect(h.state.radarBase).toHaveLength(1);
    h.services.recompute.recomputeReport();
    expect(h.state.report).not.toBeNull();
    h.services.recompute.recomputeRadar();
    expect(h.state.radarBase).toHaveLength(15);
    expect(h.state.radarDirty).toBe(false);
  });
});
