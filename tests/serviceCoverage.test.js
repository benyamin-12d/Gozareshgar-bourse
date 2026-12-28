import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, makeFakeWorkerFactory } from './helpers/appHarness.js';
import { ACTIVE_STOCKS, REFERENCE_DATE, TRADING_DATES, marketWatchPayload } from './e2e/fixtures/index.js';
import { normalizeMarketWatch } from '../src/domain/normalize.js';
import { CATALOG_VERSION, compactCatalogStock } from '../src/domain/catalog.js';
import { SESSION_JOB, VOLUME_JOB } from '../src/app/jobConfig.js';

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
  for (const h of harnesses) {
    try {
      if (h.state.catalogPersistTimer) clearTimeout(h.state.catalogPersistTimer);
      if (h.state.toastTimer) clearTimeout(h.state.toastTimer);
      await h.db.close();
    } catch {
      // ignore
    }
  }
  harnesses = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function activeStocksFixture() {
  return normalizeMarketWatch(marketWatchPayload()).stocks;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 80) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

async function waitFor(predicate, rounds = 400) {
  for (let i = 0; i < rounds; i += 1) {
    if (predicate()) return true;
    await Promise.resolve();
  }
  return predicate();
}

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

function setupQueueState(h, { days = 2 } = {}) {
  h.state.ready = true;
  h.services.core.setStocks(activeStocksFixture());
  h.state.tradingDates = TRADING_DATES;
  h.state.sessionInfo = { tradeDate: REFERENCE_DATE };
  h.state.settings.queue_history_days = days;
}

function setupWatchState(h, rows, { liveOpen = true } = {}) {
  h.state.ready = true;
  h.state.liveOpen = liveOpen;
  h.services.core.setStocks(activeStocksFixture());
  h.state.tradingDates = TRADING_DATES;
  h.state.tradingDatesUpdatedAt = new Date().toISOString();
  h.state.sessionInfo = { tradeDate: REFERENCE_DATE };
  h.state.watchlist = rows;
}

function captureToasts(h) {
  const calls = [];
  const spy = vi.spyOn(h.services.view, 'showToast').mockImplementation((message, tone) => {
    calls.push({ message, tone });
  });
  return { calls, spy };
}

describe('marketService coverage', () => {
  it('checkMarketStatusLight enforces guards, handles malformed/failed responses, and triggers session-open refresh', async () => {
    const h = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);

    h.state.ready = true;
    h.state.marketLoading = true;
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);
    h.state.marketLoading = false;

    h.state.jobs.market = Promise.resolve();
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);
    h.state.jobs.market = null;

    h.state.lastStatusCheckAt = Date.now();
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);
    h.state.lastStatusCheckAt = 0;

    h.state.jobs.statusCheck = Promise.resolve();
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);
    h.state.jobs.statusCheck = null;

    const previousVisibility = globalThis.document.visibilityState;
    globalThis.document.visibilityState = 'hidden';
    await h.services.market.checkMarketStatusLight();
    expect(h.calls).toHaveLength(0);
    globalThis.document.visibilityState = previousVisibility;

    const startCall = h.services.market.checkMarketStatusLight();
    const statusJob = h.state.jobs.statusCheck;
    expect(statusJob).toBeTruthy();
    await startCall;
    await statusJob;
    const refreshJob = h.state.jobs.market;
    expect(refreshJob).toBeTruthy();
    await refreshJob;

    expect(h.state.lastStatusCheckAt).toBeGreaterThan(0);
    expect(h.state.marketIndex).toMatchObject({ tradeDate: REFERENCE_DATE });
    expect(h.state.liveOpen).toBe(true);
    expect(h.state.marketStatus).toMatchObject({ isOpen: true, source: 'server' });
    expect(h.calls.some((url) => url.includes('/Index/GetIndexB2History/'))).toBe(true);
    const marketWatchCalls = h.calls.filter((url) => url.includes('/ClosingPrice/GetMarketWatch')).length;
    expect(marketWatchCalls).toBeGreaterThan(0);

    // Same open state: no refresh, header render branch only.
    h.state.lastStatusCheckAt = 0;
    const sameCall = h.services.market.checkMarketStatusLight();
    const sameJob = h.state.jobs.statusCheck;
    await sameCall;
    await sameJob;
    await flushMicrotasks();
    expect(h.state.liveOpen).toBe(true);
    expect(h.calls.filter((url) => url.includes('/ClosingPrice/GetMarketWatch')).length).toBe(
      marketWatchCalls,
    );
  });

  it('checkMarketStatusLight handles invalid overview and failed overview requests without throwing', async () => {
    const h = await harness({ server: { overview: 'open' } });
    h.state.ready = true;
    h.state.lastStatusCheckAt = 0;
    h.api.getMarketOverview = async () => ({});
    const invalidCall = h.services.market.checkMarketStatusLight();
    const invalidJob = h.state.jobs.statusCheck;
    await invalidCall;
    await invalidJob;
    expect(h.state.jobs.statusCheck).toBeNull();

    h.state.lastStatusCheckAt = 0;
    h.api.getMarketOverview = async () => {
      throw new Error('overview down');
    };
    const failedCall = h.services.market.checkMarketStatusLight();
    const failedJob = h.state.jobs.statusCheck;
    await failedCall;
    await failedJob;
    expect(h.state.jobs.statusCheck).toBeNull();
  });

  it('checkMarketStatusLight triggers session-close refresh when live session ends', async () => {
    vi.setSystemTime(new Date('2026-12-23T13:15:00.000Z'));
    const h = await harness({
      now: new Date('2026-12-23T13:15:00.000Z'),
      server: { overview: 'closed', dailyMode: 'complete' },
    });
    h.state.ready = true;
    h.state.liveOpen = true;
    h.state.marketStatus = { isOpen: true, source: 'server' };
    h.state.lastStatusCheckAt = 0;
    const statusCall = h.services.market.checkMarketStatusLight();
    const statusJob = h.state.jobs.statusCheck;
    await statusCall;
    await statusJob;
    const refreshJob = h.state.jobs.market;
    expect(refreshJob).toBeTruthy();
    await refreshJob;
    await flushMicrotasks();
    expect(h.state.liveOpen).toBe(false);
    expect(h.state.marketStatus).toMatchObject({ isOpen: false, source: 'server' });
    expect(h.calls.some((url) => url.includes('/GetInstrmentsHistoryInDay/'))).toBe(true);
    expect(h.state.jobs.market).toBeNull();
  });

  it('refreshMarket guards concurrent manual refresh and notifies in-progress', async () => {
    const h = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h.state.ready = true;
    const gate = deferred();
    let overviewCalls = 0;
    const originalOverview = h.api.getMarketOverview;
    h.api.getMarketOverview = async (...args) => {
      overviewCalls += 1;
      if (overviewCalls === 1) await gate.promise;
      return originalOverview(...args);
    };
    const toastRoot = { innerHTML: '' };
    const originalGetElementById = globalThis.document.getElementById;
    globalThis.document.getElementById = (id) => (id === 'toast-root' ? toastRoot : null);
    try {
      const first = h.services.market.refreshMarket({ manual: false, reason: 'auto' });
      expect(h.state.jobs.market).toBeTruthy();
      const second = h.services.market.refreshMarket({ manual: true, reason: 'manual' });
      expect(overviewCalls).toBe(1);
      expect(toastRoot.innerHTML).toContain('به‌روزرسانی بازار در حال انجام است');
      gate.resolve();
      await Promise.all([first, second]);
    } finally {
      globalThis.document.getElementById = originalGetElementById;
    }
    expect(overviewCalls).toBe(1);
    await flushMicrotasks();
    expect(h.state.jobs.market).toBeNull();
  });

  it('refreshMarket surfaces live watch emptiness, live watch failure, and malformed overview', async () => {
    const h = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h.state.ready = true;
    const originalWatch = h.api.getMarketWatch;
    h.api.getMarketWatch = async () => ({ marketwatch: [] });
    await h.services.market.refreshMarket();
    expect(h.state.marketError).toContain('دادهٔ زندهٔ بازار خالی بود');
    h.api.getMarketWatch = originalWatch;

    const h2 = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h2.state.ready = true;
    h2.api.getMarketWatch = async () => {
      throw new Error('live watch down');
    };
    await h2.services.market.refreshMarket();
    expect(h2.state.marketError).toContain('live watch down');

    const h3 = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h3.state.ready = true;
    h3.api.getMarketOverview = async () => {
      throw new Error('overview boom');
    };
    await h3.services.market.refreshMarket();
    expect(h3.state.marketError).toBe('overview boom');
    expect(h3.state.liveOpen).toBe(false);
    expect(h3.state.marketStatus).toMatchObject({ source: 'local' });
    expect(h3.state.marketLoading).toBe(false);
    expect(h3.state.jobs.market).toBeNull();
  });

  it('refreshMarket marks stale open status, keeps fallback error offline, and kicks derived jobs on removal', async () => {
    const h = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h.state.ready = true;
    const openPayload = {
      marketOverview: {
        indexLastValue: 2_500_000,
        indexChange: 1000,
        marketState: 'O',
        marketStateTitle: 'باز',
        marketActivityDEven: 20261222,
        marketActivityZTotTran: 100,
        marketActivityQTotCap: 1_000_000,
      },
    };
    h.api.getMarketOverview = async () => openPayload;
    await h.services.market.refreshMarket();
    expect(h.state.liveOpen).toBe(false);
    expect(h.state.marketStatus).toMatchObject({ code: 'closed', isOpen: false });
    expect(h.state.marketStatus.reason).toContain('جلسهٔ امروز');

    const offline = await harness({
      server: { overview: 'closed', dailyMode: 'complete' },
      isOnline: () => false,
    });
    await offline.services.market.refreshMarket();
    expect(offline.state.stocks).toHaveLength(0);
    expect(offline.state.marketError).toContain('دادهٔ بازار هنوز در دسترس نیست');
    expect(offline.state.dailyRetry).toMatchObject({ date: REFERENCE_DATE, attempts: 0 });

    const h3 = await harness({ server: { overview: 'open', dailyMode: 'complete' } });
    h3.state.ready = true;
    h3.state.settings.volume_avg_days = 1;
    const stocks = activeStocksFixture();
    h3.state.activeDisplay = {
      tradeDate: REFERENCE_DATE,
      capturedAt: '2026-12-23T06:30:00.000Z',
      fetchedAt: '2026-12-23T06:30:00.000Z',
      stocks: [...stocks, { insCode: '99999999999999999', symbol: 'حذف‌شده' }],
      totalInstruments: stocks.length + 1,
      source: 'live',
      isLive: true,
      isPartial: false,
      isStale: false,
    };
    await h3.services.market.refreshMarket();
    expect(h3.state.liveOpen).toBe(true);
    expect(h3.state.jobs.catalog).toBeTruthy();
    await vi.advanceTimersByTimeAsync(800);
    await waitFor(
      () =>
        h3.state.jobs.catalog === null && h3.state.jobs.volumes === null && h3.state.jobs.sectors === null,
      600,
    );
    expect(h3.calls.some((url) => url.includes('/MarketData/GetInstrumentStateTop/'))).toBe(true);
  });

  it('kickDerivedJobs ignores offline/not-ready and dispatches all jobs when ready', async () => {
    const h = await harness();
    h.services.market.kickDerivedJobs({ force: true });
    expect(h.state.jobs).toMatchObject({
      watchlist: null,
      sectors: null,
      volumes: null,
      catalog: null,
    });
    h.state.ready = true;
    h.services.market.kickDerivedJobs({ force: false });
    await flushMicrotasks();
    expect(h.state.jobs.catalog || h.state.jobs.sectors || h.state.jobs.volumes).toBeTruthy();
  });
});

describe('queueService coverage', () => {
  it('startQueueBackfill enforces guards, handles cache errors, and records worker creation failure', async () => {
    let online = true;
    let failCreate = false;
    const fake = makeFakeWorkerFactory();
    const h = await harness({
      createWorker: () => {
        if (failCreate) throw new Error('worker boom');
        return fake.factory();
      },
      isOnline: () => online,
    });
    setupQueueState(h);
    const { calls: toasts } = captureToasts(h);
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');

    h.state.queueBackfill = { running: true, jobId: 'active' };
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1)).toMatchObject({ tone: 'info' });
    expect(toasts.at(-1).message).toContain('در حال انجام');
    h.state.queueBackfill = null;

    online = false;
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1)).toMatchObject({ tone: 'error' });
    expect(toasts.at(-1).message).toContain('اینترنت');
    online = true;

    const repo = h.state.repo;
    h.state.repo = null;
    await h.services.queue.startQueueBackfill(bank.insCode);
    h.state.repo = repo;
    expect(fake.workers).toHaveLength(0);

    await h.services.queue.startQueueBackfill('missing-ins-code');
    expect(toasts.at(-1).message).toContain('پیدا نشد');

    const dates = h.state.tradingDates;
    h.state.tradingDates = [];
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1)).toMatchObject({ tone: 'warning' });
    expect(toasts.at(-1).message).toContain('تاریخ‌های معاملاتی');
    h.state.tradingDates = dates;

    const originalCached = h.repo.getQueueCachedDates.bind(h.repo);
    h.repo.getQueueCachedDates = async () => {
      throw new Error('disk full');
    };
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1).message).toContain('فضای مرورگر');
    h.repo.getQueueCachedDates = originalCached;

    h.state.settings.queue_history_days = 2;
    h.repo.getQueueCachedDates = async () => new Set(TRADING_DATES.slice(1, 3));
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1)).toMatchObject({ tone: 'info' });
    expect(toasts.at(-1).message).toContain('کامل است');
    h.repo.getQueueCachedDates = originalCached;

    failCreate = true;
    await h.services.queue.startQueueBackfill(bank.insCode);
    expect(toasts.at(-1)).toMatchObject({ tone: 'error' });
    expect(toasts.at(-1).message).toContain('اجرای Worker ممکن نشد');
    expect(h.state.queueBackfill).toBeNull();
    expect(h.state.queueBackfillWorker).toBeNull();
  });

  it('startQueueBackfill rejects when Web Workers are unavailable', async () => {
    const savedWorker = globalThis.Worker;
    globalThis.Worker = undefined;
    try {
      const h = await harness();
      setupQueueState(h);
      const { calls: toasts } = captureToasts(h);
      const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
      await h.services.queue.startQueueBackfill(bank.insCode);
      expect(toasts.at(-1)).toMatchObject({ tone: 'error' });
      expect(toasts.at(-1).message).toContain('Web Worker');
    } finally {
      if (savedWorker === undefined) delete globalThis.Worker;
      else globalThis.Worker = savedWorker;
    }
  });

  it('updateQueueBackfillUi updates matching elements and tolerates missing document', async () => {
    const h = await harness();
    setupQueueState(h);
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    h.state.queueCoverage.set(bank.insCode, { total: 2, cached: 0, missing: 2 });
    const elements = [
      { dataset: { queueHistory: bank.insCode }, innerHTML: '' },
      { dataset: { queueHistory: 'unknown-code' }, innerHTML: '' },
    ];
    const originalQuery = globalThis.document.querySelectorAll;
    const savedDocument = globalThis.document;
    globalThis.document.querySelectorAll = (selector) =>
      selector === '[data-queue-history]' ? elements : [];
    try {
      h.services.queue.updateQueueBackfillUi();
      expect(elements[0].innerHTML.length).toBeGreaterThan(0);
      expect(elements[1].innerHTML).toBe('');
      delete globalThis.document;
      expect(() => h.services.queue.updateQueueBackfillUi()).not.toThrow();
    } finally {
      globalThis.document = savedDocument;
      globalThis.document.querySelectorAll = originalQuery;
    }
  });

  it('handles messages, storage-less day errors, finish toasts, worker errors and cancellation', async () => {
    const fake = makeFakeWorkerFactory();
    const h = await harness({ createWorker: fake.factory });
    setupQueueState(h, { days: 2 });
    const { calls: toasts } = captureToasts(h);
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');

    await h.services.queue.handleQueueBackfillMessage({ type: 'day', jobId: 'missing' });
    await h.services.queue.finishQueueBackfill();
    h.services.queue.cancelQueueBackfill();

    await h.services.queue.startQueueBackfill(bank.insCode);
    const worker = fake.workers[0];
    const jobId = worker.sent[0].jobId;

    worker.emit({ type: 'day', jobId: 'other', date: 19900101, ok: false, error: 'ignored' });
    await flushMicrotasks();
    expect(h.state.queueBackfill.done).toBe(0);

    worker.emit({ type: 'started', jobId, total: 7 });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill.total).toBe(7);
    worker.emit({ type: 'started', jobId, total: 'bad' });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill.total).toBe(7);

    worker.emit({ type: 'day', jobId, date: 19900102, ok: false, error: 'fetch fail' });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill).toMatchObject({ failed: 1, done: 1 });
    expect(h.state.queueBackfill.errors[0]).toContain('fetch fail');

    worker.emit({ type: 'day', jobId, date: 19900103, ok: false });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill).toMatchObject({ failed: 2, done: 2 });
    expect(h.state.queueBackfill.errors[1]).toContain('خطای دریافت');

    worker.emit({ type: 'day', jobId, date: 19900104, ok: true, buyPeak: 20, buyEpisodes: 1 });
    await h.state.queueBackfillChain;
    expect(h.state.queueBackfill).toMatchObject({ failed: 2, done: 3 });

    worker.emit({ type: 'done', jobId });
    await h.state.queueBackfillChain;
    await flushMicrotasks();
    expect(h.state.queueBackfill).toBeNull();
    expect(worker.terminated).toBe(true);
    expect(toasts.at(-1)).toMatchObject({ tone: 'warning' });
    expect(toasts.at(-1).message).toContain('روز ناموفق بود');

    await h.services.queue.startQueueBackfill(ACTIVE_STOCKS[1].insCode);
    const worker2 = fake.workers[1];
    const jobId2 = worker2.sent[0].jobId;
    worker2.emit({ type: 'day', jobId: jobId2, date: 19900105, ok: true });
    await h.state.queueBackfillChain;
    worker2.emit({ type: 'done', jobId: jobId2 });
    await h.state.queueBackfillChain;
    await flushMicrotasks();
    expect(toasts.at(-1)).toMatchObject({ tone: 'success' });
    expect(toasts.at(-1).message).toContain('کامل شد');

    await h.services.queue.startQueueBackfill(ACTIVE_STOCKS[2].insCode);
    await h.services.queue.finishQueueBackfill({ error: 'worker exploded' });
    expect(toasts.at(-1)).toMatchObject({ tone: 'error' });
    expect(toasts.at(-1).message).toContain('worker exploded');

    await h.services.queue.startQueueBackfill(ACTIVE_STOCKS[3].insCode);
    const worker4 = fake.workers.at(-1);
    h.services.queue.cancelQueueBackfill();
    await h.state.queueBackfillChain;
    await flushMicrotasks();
    expect(worker4.terminated).toBe(true);
    expect(toasts.at(-1)).toMatchObject({ tone: 'info' });
    expect(toasts.at(-1).message).toContain('لغو شد');

    await h.services.queue.startQueueBackfill(ACTIVE_STOCKS[4].insCode);
    const worker5 = fake.workers.at(-1);
    worker5.onerror(null);
    await h.state.queueBackfillChain;
    await flushMicrotasks();
    expect(h.state.queueBackfill).toBeNull();
    expect(toasts.at(-1)).toMatchObject({ tone: 'error' });
    expect(toasts.at(-1).message).toContain('خطای Web Worker');
  });

  it('syncs queue observations for watchlist rows and skips empty or unresolved entries', async () => {
    const h = await harness();
    setupQueueState(h);
    await h.services.queue.syncQueueObservationsForWatchlist();

    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    const bankStock = activeStocksFixture().find((stock) => stock.insCode === bank.insCode);
    h.state.instrumentInfo.set(bank.insCode, {
      insCode: bank.insCode,
      sectorCode: '41',
      maxAllowed: bankStock.maxAllowed,
      minAllowed: bankStock.minAllowed,
    });
    h.state.watchlist = [watchlistRow(bank)];
    await h.services.queue.syncQueueObservationsForWatchlist();
    const rows = await h.db.query('SELECT * FROM queue_daily_history WHERE ins_code = ?', [bank.insCode]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trade_date: REFERENCE_DATE, source: 'live' });

    h.state.watchlist = [{ id: 9, symbol: 'ناموجود', ins_code: 'x' }];
    await h.services.queue.syncQueueObservationsForWatchlist();
  });
});

describe('watchlistService coverage', () => {
  it('resolves watchlist identities and skips unresolved rows', async () => {
    const h = await harness();
    const stocks = activeStocksFixture();
    h.services.core.setStocks(stocks);
    const ford = stocks[0];
    h.state.watchlist = [
      { id: 1, symbol: ford.symbol, ins_code: 'wrong-code', name: 'wrong name' },
      { id: 2, symbol: 'ناموجود', ins_code: 'missing', name: 'none' },
    ];
    await h.services.watchlist.resolveWatchlistIdentity();
    expect(h.state.watchlist[0]).toMatchObject({ ins_code: ford.insCode, name: ford.name });
    expect(h.state.watchlist[1]).toMatchObject({ ins_code: 'missing' });
  });

  it('loadDerivedData fills queue coverage/stats for active queue stocks across window branches', async () => {
    const h = await harness();
    const stocks = activeStocksFixture();
    h.services.core.setStocks(stocks);
    const bank = stocks.find((stock) => stock.symbol === 'وبملت');
    h.state.sessionInfo = { tradeDate: REFERENCE_DATE };
    h.state.tradingDates = TRADING_DATES;
    h.state.settings.queue_history_days = 2;
    h.state.watchlist = [
      watchlistRow(ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت')),
      { id: 2, symbol: 'ناموجود', ins_code: 'x' },
    ];
    await h.repo.saveQueueHistoricalDay({
      insCode: bank.insCode,
      tradeDate: TRADING_DATES[1],
      buyPeak: 100,
      buyEpisodes: 1,
      sellPeak: 0,
      sellEpisodes: 0,
      fetchedAt: new Date().toISOString(),
    });
    await h.services.watchlist.loadDerivedData();
    expect(h.state.queueCoverage.get(bank.insCode)).toEqual({ total: 2, cached: 1, missing: 1 });
    const statsKeys = [...h.state.queueStats.keys()];
    expect(statsKeys.length).toBeGreaterThan(0);
    expect([...h.state.queueStats.values()][0]).toMatchObject({ avgVolume: 100, count: 1 });

    h.state.tradingDates = [];
    await h.services.watchlist.loadDerivedData();
    expect(h.state.queueCoverage.get(bank.insCode)).toEqual({ total: 0, cached: 0, missing: 0 });
    expect([...h.state.queueStats.values()][0]).toMatchObject({ avgVolume: 0, count: 0 });
  });

  it('watchlistNeedsWork covers empty, unresolved, stale info/flow, and missing/fresh prices', async () => {
    const h = await harness();
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(false);
    h.state.ready = true;
    const stocks = activeStocksFixture();
    h.services.core.setStocks(stocks);
    const ford = stocks[0];
    h.state.watchlist = [{ id: 99, symbol: 'ناموجود', ins_code: 'missing' }];
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(false);

    h.state.watchlist = [watchlistRow(ACTIVE_STOCKS[0], { buy_price: 5800, sale_price: 6350 })];
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(true);

    const nowIso = new Date().toISOString();
    h.state.instrumentInfo.set(ford.insCode, { insCode: ford.insCode, updatedAt: nowIso });
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(true);

    h.state.flowCache.set(ford.insCode, { tradeDate: REFERENCE_DATE, updatedAt: nowIso });
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(false);

    h.state.flowCache.set(ford.insCode, { tradeDate: 20261222, updatedAt: nowIso });
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(true);

    h.state.flowCache.set(ford.insCode, { tradeDate: REFERENCE_DATE, updatedAt: nowIso });
    h.state.watchlist = [watchlistRow(ACTIVE_STOCKS[0])];
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(true);
    h.state.priceCache.set(ford.insCode, { rows: [], updatedAt: nowIso });
    expect(h.services.watchlist.watchlistNeedsWork()).toBe(false);
  });

  it('skips fresh cached info/flow/price on non-force runs while processing another row', async () => {
    const h = await harness();
    const fordDef = ACTIVE_STOCKS[0];
    const fmlDef = ACTIVE_STOCKS[1];
    setupWatchState(h, [
      watchlistRow(fordDef, { buy_price: 5800, sale_price: 6350 }),
      watchlistRow(fmlDef, { id: 2 }),
    ]);
    const stocks = activeStocksFixture();
    const ford = stocks.find((stock) => stock.insCode === fordDef.insCode);
    const fml = stocks.find((stock) => stock.insCode === fmlDef.insCode);
    const nowIso = new Date().toISOString();
    h.state.instrumentInfo.set(ford.insCode, {
      insCode: ford.insCode,
      sectorCode: '27',
      sectorPE: 7.5,
      updatedAt: nowIso,
    });
    h.state.flowCache.set(ford.insCode, {
      tradeDate: REFERENCE_DATE,
      records: [],
      fetchedAt: nowIso,
      updatedAt: nowIso,
    });
    h.state.priceCache.set(fml.insCode, { rows: [], updatedAt: nowIso });

    const seen = { info: [], hist: [], today: [], price: [] };
    const api = h.api;
    const originalInfo = api.getInstrumentInfo;
    const originalHist = api.getClientTypeHistory;
    const originalToday = api.getClientTypeToday;
    const originalPrice = api.getPriceHistory;
    api.getInstrumentInfo = async (code, ...args) => {
      seen.info.push(code);
      return originalInfo(code, ...args);
    };
    api.getClientTypeHistory = async (code, ...args) => {
      seen.hist.push(code);
      return originalHist(code, ...args);
    };
    api.getClientTypeToday = async (code, ...args) => {
      seen.today.push(code);
      return originalToday(code, ...args);
    };
    api.getPriceHistory = async (code, ...args) => {
      seen.price.push(code);
      return originalPrice(code, ...args);
    };

    const result = await h.services.watchlist.kickWatchlistJob({ force: false });
    expect(result).toMatchObject({ ok: true });
    expect(seen.info).toEqual([fml.insCode]);
    expect(seen.hist).toEqual([fml.insCode]);
    expect(seen.today).toEqual([fml.insCode]);
    expect(seen.price).toEqual([]);
    expect(h.state.instrumentInfo.get(fml.insCode)).toBeTruthy();
    expect(h.state.flowCache.get(fml.insCode)?.tradeDate).toBe(REFERENCE_DATE);
  });

  it('handles per-item failures, cooldown skip, and cooldown reset', async () => {
    const h = await harness();
    const bankDef = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    setupWatchState(h, [watchlistRow(bankDef, { buy_price: 1000, sale_price: 1100 })]);
    const originalHist = h.api.getClientTypeHistory;
    const originalToday = h.api.getClientTypeToday;
    let failedCalls = 0;
    h.api.getClientTypeHistory = async () => {
      failedCalls += 1;
      throw new Error('flow down');
    };
    h.api.getClientTypeToday = async () => {
      throw new Error('today down');
    };

    const failed = await h.services.watchlist.kickWatchlistJob({ force: false });
    expect(failed).toMatchObject({ ok: false });
    expect(failedCalls).toBe(1);
    expect(h.state.watchlistJob.running).toBe(false);
    expect(h.state.watchlistJob.error).toContain('flow down');
    expect(h.state.derivedErrors.watchlist).toContain('flow down');
    expect(h.state.jobs.watchlist).toBeNull();

    const skipped = await h.services.watchlist.kickWatchlistJob({ force: false });
    expect(skipped).toEqual({ ok: true, skipped: true });
    expect(failedCalls).toBe(1);

    h.api.getClientTypeHistory = originalHist;
    h.api.getClientTypeToday = originalToday;
    h.services.watchlist.resetWatchlistCooldown();
    const recovered = await h.services.watchlist.kickWatchlistJob({ force: false });
    expect(recovered).toMatchObject({ ok: true });
    expect(h.state.derivedErrors.watchlist).toBeNull();
    expect(h.state.flowCache.get(bankDef.insCode)?.tradeDate).toBe(REFERENCE_DATE);
  });

  it('records unexpected task errors and item-level API failures', async () => {
    const h = await harness();
    const fordDef = ACTIVE_STOCKS[0];
    setupWatchState(h, [watchlistRow(fordDef)]);
    const originalCached = h.repo.getQueueCachedDates.bind(h.repo);
    h.repo.getQueueCachedDates = async () => {
      throw new Error('cache fail');
    };
    const unexpected = await h.services.watchlist.kickWatchlistJob({ force: true });
    expect(unexpected).toMatchObject({ ok: false });
    expect(h.state.derivedErrors.watchlist).toContain('cache fail');
    h.repo.getQueueCachedDates = originalCached;

    const h2 = await harness();
    setupWatchState(h2, [watchlistRow(fordDef)]);
    h2.api.getInstrumentInfo = async () => {
      throw new Error('info fail');
    };
    h2.api.getClientTypeHistory = async () => {
      throw new Error('hist fail');
    };
    h2.api.getClientTypeToday = async () => {
      throw new Error('today fail');
    };
    h2.api.getPriceHistory = async () => {
      throw new Error('price fail');
    };
    const failed = await h2.services.watchlist.kickWatchlistJob({ force: true });
    expect(failed).toMatchObject({ ok: false });
    expect(h2.state.derivedErrors.watchlist).toContain('price fail');
    expect(h2.state.priceCache.has(fordDef.insCode)).toBe(false);
    expect(h2.state.instrumentInfo.has(fordDef.insCode)).toBe(false);
  });

  it('handles today-only client type flow, empty rows, trading-date failures and legacy runner', async () => {
    const h = await harness();
    const fordDef = ACTIVE_STOCKS[0];
    setupWatchState(h, [watchlistRow(fordDef, { buy_price: 5800, sale_price: 6350 })]);
    h.api.getClientTypeHistory = async () => ({ clientType: [] });
    const result = await h.services.watchlist.kickWatchlistJob({ force: true });
    expect(result).toMatchObject({ ok: true });
    const flow = h.state.flowCache.get(fordDef.insCode);
    expect(flow.records).toHaveLength(1);
    expect(flow.records[0].date).toBe(REFERENCE_DATE);

    const legacy = await harness();
    setupWatchState(legacy, [watchlistRow(fordDef, { buy_price: 5800, sale_price: 6350 })]);
    await legacy.services.watchlist.runWatchlistJob(true);
    expect(legacy.state.watchlistJob).toMatchObject({ running: false, error: null });

    const emptyRows = await harness();
    legacy.state.ready = true;
    emptyRows.state.ready = true;
    emptyRows.services.core.setStocks(activeStocksFixture());
    emptyRows.state.watchlist = [{ id: 1, symbol: 'ناموجود', ins_code: 'missing' }];
    const emptyResult = await emptyRows.services.watchlist.kickWatchlistJob({ force: true });
    expect(emptyResult).toMatchObject({ ok: true, value: 'ok' });

    const failedDates = await harness({ apiOptions: { failIndex: () => true } });
    setupWatchState(failedDates, [watchlistRow(fordDef, { buy_price: 5800, sale_price: 6350 })]);
    failedDates.state.tradingDates = [];
    failedDates.state.tradingDatesUpdatedAt = null;
    const dateFail = await failedDates.services.watchlist.kickWatchlistJob({ force: true });
    expect(dateFail).toMatchObject({ ok: false });
    expect(failedDates.state.derivedErrors.watchlist).toBeTruthy();
  });

  it('pending recheck queues a second run when kicked while in flight', async () => {
    const h = await harness();
    const fordDef = ACTIVE_STOCKS[0];
    setupWatchState(h, [watchlistRow(fordDef, { buy_price: 5800, sale_price: 6350 })]);
    const gate = deferred();
    const started = deferred();
    const originalInfo = h.api.getInstrumentInfo;
    let infoCalls = 0;
    h.api.getInstrumentInfo = async (code, ...args) => {
      infoCalls += 1;
      if (infoCalls === 1) {
        started.resolve();
        await gate.promise;
      }
      return originalInfo(code, ...args);
    };
    const first = h.services.watchlist.kickWatchlistJob({ force: true });
    expect(h.state.jobs.watchlist).toBeTruthy();
    await started.promise;
    const second = h.services.watchlist.kickWatchlistJob({ force: true });
    expect(second).toBe(h.state.jobs.watchlist);
    gate.resolve();
    await first;
    await waitFor(() => h.state.jobs.watchlist === null && h.state.watchlistJob.running === false, 800);
    expect(infoCalls).toBe(2);
    // The queued forced re-run executed after the first pass completed.
    expect(h.state.watchlistJob.running).toBe(false);
    expect(h.state.watchlistJob.error).toBeNull();
  });

  it('applies closing fallback during watchlist job and updates display session', async () => {
    const h = await harness({ server: { overview: 'closed', dailyMode: 'missing' } });
    const bankDef = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    setupWatchState(h, [watchlistRow(bankDef, { buy_price: 1000, sale_price: 1100 })], {
      liveOpen: false,
    });
    const stocks = activeStocksFixture();
    h.state.marketIndex = { tradeDate: REFERENCE_DATE, activityTrades: 0, activityValue: 0 };
    h.state.activeDisplay = {
      tradeDate: REFERENCE_DATE,
      source: 'daily',
      isLive: false,
      capturedAt: '2026-12-23T06:30:00.000Z',
      fetchedAt: '2026-12-23T06:30:00.000Z',
      stocks,
      totalInstruments: stocks.length,
      isPartial: false,
      isStale: false,
    };
    const result = await h.services.watchlist.kickWatchlistJob({ force: true });
    expect(result).toMatchObject({ ok: true });
    expect(h.state.closingSession.tradeDate).toBe(REFERENCE_DATE);
    expect(h.state.sessionInfo.closingInfo).toMatchObject({ count: 1, date: REFERENCE_DATE });
    const bank = h.state.stocks.find((stock) => stock.insCode === bankDef.insCode);
    expect(bank).toMatchObject({ closingInfoApplied: true });
    expect(h.calls.some((url) => url.includes(`/GetClosingPriceInfo/${bankDef.insCode}`))).toBe(true);
  });
});

describe('catalog service coverage', () => {
  it('queues a pending forced re-run while running and saves persistent catalog', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    const first = h.services.catalog.kickCatalogJob({ force: true });
    const firstPromise = h.state.jobs.catalog;
    expect(firstPromise).toBeTruthy();
    expect(first).toBe(firstPromise);
    expect(h.services.catalog.kickCatalogJob({ force: true })).toBe(firstPromise);
    await vi.advanceTimersByTimeAsync(800);
    await first;
    await vi.advanceTimersByTimeAsync(800);
    await waitFor(() => h.state.jobs.catalog === null, 800);
    expect(
      h.calls.filter((url) => url.includes('/MarketData/GetInstrumentStateTop/')).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('applies 30-minute failure cooldown, same-day skip, and direct save/persist helpers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness();
    h.state.ready = true;
    const originalTop = h.api.getInstrumentStateTop;
    h.api.getInstrumentStateTop = async () => ({ instrumentState: [] });
    const failing = h.services.catalog.kickCatalogJob({ force: true });
    await vi.advanceTimersByTimeAsync(800);
    await expect(failing).resolves.toMatchObject({ ok: false });
    expect(h.state.jobs.catalog).toBeNull();

    const callsBefore = h.calls.length;
    const skipped = await h.services.catalog.kickCatalogJob({ force: false });
    expect(skipped).toMatchObject({ ok: true, skipped: true });
    expect(h.calls.length).toBe(callsBefore);

    h.api.getInstrumentStateTop = originalTop;
    vi.setSystemTime(new Date(Date.now() + 30 * 60 * 1000 + 1000));
    const retried = h.services.catalog.kickCatalogJob({ force: false });
    await vi.advanceTimersByTimeAsync(800);
    await retried;
    await waitFor(() => h.state.jobs.catalog === null, 800);
    expect(h.state.catalogMeta.scannedAt).toBeTruthy();
    expect(h.calls.length).toBeGreaterThan(callsBefore);

    const sameDayCalls = h.calls.length;
    const sameDay = await h.services.catalog.kickCatalogJob({ force: false });
    expect(sameDay).toBeUndefined();
    expect(h.calls.length).toBe(sameDayCalls);

    const savedRepo = h.state.repo;
    h.state.repo = null;
    await expect(h.services.catalog.saveInstrumentCatalog()).resolves.toBeUndefined();
    h.state.repo = savedRepo;
    h.services.catalog.scheduleCatalogPersist();
    const timer = h.state.catalogPersistTimer;
    expect(timer).toBeTruthy();
    h.services.catalog.scheduleCatalogPersist();
    expect(h.state.catalogPersistTimer).toBe(timer);
    await vi.advanceTimersByTimeAsync(4100);
    await flushMicrotasks();
    expect(h.state.catalogPersistTimer).toBeNull();
    const snapshot = await h.repo.getSnapshot('instrument_catalog');
    expect(snapshot.data.version).toBe(CATALOG_VERSION);
    warn.mockRestore();
  });

  it('validates merge input and handles compact/unchanged catalog entries', async () => {
    const h = await harness();
    expect(h.services.catalog.mergeStocksIntoCatalog(null)).toBe(false);
    expect(h.services.catalog.mergeStocksIntoCatalog([])).toBe(false);
    expect(h.services.catalog.mergeStocksIntoCatalog([{ insCode: '', symbol: 'x' }])).toBe(false);
    const stock = activeStocksFixture()[0];
    const entry = compactCatalogStock({ ...stock, halted: false });
    h.state.instrumentCatalog.set(String(entry.insCode), entry);
    expect(h.services.catalog.mergeStocksIntoCatalog([stock])).toBe(false);
    const freshEntry = compactCatalogStock({ ...stock, halted: true, haltedSince: 20261220 });
    h.state.instrumentCatalog.set('55555555555555555', { ...freshEntry, insCode: '55555555555555555' });
    expect(h.services.catalog.stocksWithHaltedCatalog([])).toHaveLength(1);
  });
});

describe('sector service coverage', () => {
  it('clears attempted set on force, uses cached info path, and records item errors', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    const stocks = h.state.stocks;
    const nowIso = new Date().toISOString();
    const bank = stocks.find((stock) => stock.sectorCode === '41');
    h.state.instrumentInfo.set(bank.insCode, {
      insCode: bank.insCode,
      sectorCode: '41',
      sectorName: 'بانک‌ها و موسسات اعتباری',
      sectorPE: 9.5,
      updatedAt: nowIso,
    });
    h.state.sectorAttempted.add('27');
    h.state.sectorAttempted.add('33');
    await h.services.sector.kickSectorJob({ force: false });
    await flushMicrotasks();
    expect(h.state.sectorCache.get('41')).toMatchObject({ sector_pe: 9.5, source: 'direct' });
    expect(h.state.sectorAttempted.has('27')).toBe(true);
    expect(h.calls.some((url) => url.includes('/Instrument/GetInstrumentInfo/'))).toBe(false);

    const h2 = await harness();
    h2.state.ready = true;
    h2.services.core.setStocks(activeStocksFixture());
    h2.state.sectorAttempted.add('legacy');
    const originalInfo = h2.api.getInstrumentInfo;
    let calls = 0;
    h2.api.getInstrumentInfo = async (code, ...args) => {
      calls += 1;
      if (calls === 1) return {};
      return originalInfo(code, ...args);
    };
    const job = h2.services.sector.kickSectorJob({ force: true });
    await job;
    expect(h2.state.sectorAttempted.has('legacy')).toBe(false);
    expect(h2.state.derivedErrors.sectors).toContain('برخی P/Eهای صنعت دریافت نشدند');
    expect(h2.state.sectorRefresh).toMatchObject({ running: false });
    expect(calls).toBeGreaterThan(0);
  });

  it('returns early for guard conditions and groups only sector-coded stocks', async () => {
    const h = await harness();
    const pending = Promise.resolve();
    h.state.jobs.sectors = pending;
    expect(h.services.sector.kickSectorJob()).toBe(pending);
    h.state.jobs.sectors = null;
    await expect(h.services.sector.kickSectorJob()).resolves.toBeUndefined();
    h.state.ready = true;
    h.state.stocks = [{ insCode: '1', symbol: 'بدون صنعت' }];
    const groups = h.services.sector.collectSectorGroups();
    expect(groups.size).toBe(0);
    await expect(h.services.sector.kickSectorJob()).resolves.toBeUndefined();
  });
});

describe('volume service coverage', () => {
  it('uses metaFresh and partial-refresh cooldown paths without refetching', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES.slice(0, 8);
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.settings.volume_avg_days = 2;
    await h.services.volume.kickVolumeJob({ force: true });
    const dailyCalls = h.calls.filter((url) => url.includes('/GetInstrmentsHistoryInDay/')).length;
    expect(dailyCalls).toBe(2);

    await h.services.volume.kickVolumeJob({ force: false });
    expect(h.calls.filter((url) => url.includes('/GetInstrmentsHistoryInDay/')).length).toBe(dailyCalls);
    expect(h.state.volumeFailedAt).toBe(0);

    const stored = await h.repo.getDailyVolumeDates();
    const keptDate = stored[0];
    expect(keptDate).toBeTruthy();
    h.state.volumeMeta = {
      refDate: TRADING_DATES[0],
      targetDays: 3,
      builtDays: 1,
      dates: [keptDate],
      builtAt: new Date().toISOString(),
      failures: [],
      updatedAt: new Date().toISOString(),
    };
    const beforePartial = h.calls.length;
    await h.services.volume.kickVolumeJob({ force: false });
    expect(h.calls.length).toBe(beforePartial);
    expect(h.state.volumeMap.size).toBeGreaterThan(0);
    expect(VOLUME_JOB.partialRefreshCooldownMs).toBeGreaterThan(0);
  });

  it('fails cleanly when no past trading dates exist for a plan', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = [TRADING_DATES[0]];
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.settings.volume_avg_days = 2;
    await h.services.volume.kickVolumeJob({ force: true });
    expect(h.state.derivedErrors.volumes).toContain('روز معاملاتی گذشته‌ای');
    expect(h.state.volumeFailedAt).toBeGreaterThan(0);
    expect(h.state.volumeBuild.running).toBe(false);
    await expect(h.services.volume.runVolumeJob(true, 0)).rejects.toThrow();
    warn.mockRestore();
  });

  it('merges higher pending minDays while running and records partial failures', async () => {
    const h = await harness();
    h.state.ready = true;
    h.services.core.setStocks(activeStocksFixture());
    h.state.tradingDates = TRADING_DATES.slice(0, 8);
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.settings.volume_avg_days = 1;
    const gate = deferred();
    const started = deferred();
    const originalDaily = h.api.getDailyMarketHistory;
    let firstCall = true;
    h.api.getDailyMarketHistory = async (date) => {
      if (firstCall) {
        firstCall = false;
        started.resolve();
        await gate.promise;
      }
      return originalDaily(date);
    };
    const first = h.services.volume.kickVolumeJob({ force: true, minDays: 1 });
    expect(h.state.jobs.volumes).toBeTruthy();
    await started.promise;
    const second = h.services.volume.kickVolumeJob({ force: false, minDays: 4 });
    expect(second).toBe(h.state.jobs.volumes);
    gate.resolve();
    await first;
    await waitFor(() => h.state.jobs.volumes === null && !h.state.volumeBuild.running, 1500);
    expect(h.state.volumeMeta).toMatchObject({ targetDays: 4, builtDays: 4 });
    expect(h.state.volumeBuild.running).toBe(false);

    const h2 = await harness();
    h2.state.ready = true;
    h2.services.core.setStocks(activeStocksFixture());
    h2.state.tradingDates = TRADING_DATES.slice(0, 5);
    h2.state.tradingDatesUpdatedAt = new Date().toISOString();
    h2.state.settings.volume_avg_days = 2;
    const failedDate = TRADING_DATES[1];
    const originalDaily2 = h2.api.getDailyMarketHistory;
    h2.api.getDailyMarketHistory = async (date) => {
      if (Number(date) === failedDate) throw new Error('day failed');
      return originalDaily2(date);
    };
    await h2.services.volume.kickVolumeJob({ force: true });
    expect(h2.state.derivedErrors.volumes).toContain('فایل روزانه ناموفق بود');
    expect(h2.state.volumeMeta.failures).toContain(failedDate);
  });
});

describe('session service coverage', () => {
  it('enforces 5-minute trading-dates throttle and single-flight fetch', async () => {
    const h = await harness();
    h.state.liveOpen = true;
    h.state.tradingDates = [TRADING_DATES[1]];
    h.state.tradingDatesUpdatedAt = new Date().toISOString();
    h.state.tradingDatesAttemptedAt = Date.now();
    const before = h.calls.length;
    const throttled = await h.services.session.ensureTradingDates({ force: false });
    expect(throttled).toEqual([TRADING_DATES[1]]);
    expect(h.calls.length).toBe(before);

    vi.setSystemTime(new Date(Date.now() + SESSION_JOB.tradingDatesAttemptThrottleMs + 1000));
    const gate = deferred();
    const started = deferred();
    let calls = 0;
    const originalHistory = h.api.getIndexHistory;
    h.api.getIndexHistory = async (...args) => {
      calls += 1;
      started.resolve();
      await gate.promise;
      return originalHistory(...args);
    };
    const first = h.services.session.ensureTradingDates({ force: true });
    await started.promise;
    const second = h.services.session.ensureTradingDates({ force: true });
    expect(calls).toBe(1);
    gate.resolve();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(a[0]).toBe(TRADING_DATES[0]);
    expect(calls).toBe(1);
  });

  it('rejects empty trading-date payloads and preserves daily retry schedule', async () => {
    const h = await harness();
    h.api.getIndexHistory = async () => ({ indexB2: [] });
    await expect(h.services.session.ensureTradingDates({ force: true })).rejects.toThrow(
      'تاریخ‌های معاملاتی از سرور بورس دریافت نشد.',
    );

    const retry = await harness();
    retry.services.session.scheduleDailyRetry(REFERENCE_DATE, 0);
    for (let attempts = 0; attempts < SESSION_JOB.dailyRetryDelaysMs.length; attempts += 1) {
      const before = Date.now();
      retry.services.session.scheduleDailyRetry(REFERENCE_DATE, attempts);
      expect(retry.state.dailyRetry).toMatchObject({
        date: REFERENCE_DATE,
        attempts,
        nextAt: before + SESSION_JOB.dailyRetryDelaysMs[attempts],
      });
    }
    retry.services.session.scheduleDailyRetry(REFERENCE_DATE, SESSION_JOB.dailyRetryDelaysMs.length);
    expect(retry.state.dailyRetry).toBeNull();
    retry.state.dailyRetry = { date: REFERENCE_DATE, attempts: 0, nextAt: Date.now() - 1 };
    retry.services.session.scheduleDailyRetry(0, 0);
    expect(retry.state.dailyRetry).toBeNull();

    retry.state.ready = true;
    retry.state.dailyRetry = { date: TRADING_DATES[1], attempts: 0, nextAt: Date.now() - 1 };
    retry.state.liveOpen = true;
    retry.services.session.maybeRetryOfficialDaily();
    expect(retry.state.jobs.dailyRetry).toBeFalsy();
    retry.state.liveOpen = false;
    retry.state.dailySession = { tradeDate: TRADING_DATES[1], complete: true, stocks: [{ insCode: '1' }] };
    retry.services.session.maybeRetryOfficialDaily();
    expect(retry.state.dailyRetry).toBeNull();
  });

  it('notifies store subscribers on service mutations', async () => {
    const h = await harness();
    const events = [];
    const unsubscribe = h.store.subscribe((draft) => events.push(draft));
    h.services.core.setStocks(activeStocksFixture());
    expect(events).toHaveLength(1);
    expect(events[0].stocks).toHaveLength(15);
    await h.services.session.ensureTradingDates({ force: true });
    expect(events.length).toBeGreaterThan(1);
    expect(events.at(-1).tradingDates[0]).toBe(TRADING_DATES[0]);
    expect(h.store.getState()).toBe(events.at(-1));
    unsubscribe();
  });
});
