import {
  HALTED_STOCKS,
  MARKET_OVERVIEW_VARIANTS,
  REFERENCE_DATE,
  bestLimitsHistoryPayload,
  buildClosingPriceInfo,
  buildDailyHistoryPayload,
  buildHaltedPriceHistory,
  buildInstrumentStateTopPayload,
  buildInvalidClosingPriceInfo,
  clientTypeHistoryPayload,
  clientTypeTodayPayload,
  dailyRowForStock,
  findStock,
  indexHistoryPayload,
  instrumentInfoPayload,
  marketWatchPayload,
  staticThresholdPayload,
} from './fixtures/index.js';
import { TRADING_DATES } from './fixtures/tradingDates.js';
import { bestLimitsFor } from './fixtures/universe.js';

export function createFixtureState(overrides = {}) {
  return {
    overview: 'open',
    dailyMode: 'complete', // complete | incomplete | missing
    closingInfoMode: 'valid', // valid | invalid
    fail429Once: false,
    used429: false,
    latencyMs: 0,
    referenceDate: REFERENCE_DATE,
    hiddenDailyDates: [],
    ...overrides,
    metrics: {
      total: 0,
      active: 0,
      maxActive: 0,
      byStatus: {},
      paths: [],
    },
  };
}

export function resetMetrics(state) {
  state.metrics = { total: 0, active: 0, maxActive: 0, byStatus: {}, paths: [] };
}

function closingDailyList(stock, top = 30) {
  const count = Math.max(1, Math.min(Number(top) || 30, TRADING_DATES.length));
  const rows = TRADING_DATES.slice(0, count).map((date) => {
    const row = dailyRowForStock(stock, date);
    return {
      dEven: date,
      pClosing: row.pClosing,
      pDrCotVal: row.pDrCotVal,
      priceYesterday: row.priceYesterday,
      priceFirst: row.priceFirst,
      priceMin: row.priceMin,
      priceMax: row.priceMax,
      qTotTran5J: row.qTotTran5J,
      qTotCap: row.qTotCap,
      zTotTran: row.zTotTran,
    };
  });
  return { closingPriceDaily: rows };
}

/**
 * پاسخ قطعی برای هر endpoint API بورس بر اساس وضعیت سرور تست.
 * @param {ReturnType<typeof createFixtureState>} state
 * @param {string} url
 * @returns {{status: number, body: any}}
 */
export function resolveApiResponse(state, url) {
  const parsed = new URL(url);
  const path = parsed.pathname.replace(/^\/api/, '');
  const refDate = state.referenceDate;

  if (path === '/StaticData/GetTime') {
    return { status: 200, body: { currentTime: '2026-12-23T06:30:00.000Z' } };
  }
  if (path === '/ClosingPrice/GetMarketWatch') {
    return { status: 200, body: marketWatchPayload() };
  }
  if (path.startsWith('/Instrument/GetInstrumentInfo/')) {
    const code = decodeURIComponent(path.split('/').pop());
    const stock = findStock(code);
    if (!stock) return { status: 404, body: { error: 'instrument not found' } };
    return { status: 200, body: instrumentInfoPayload(stock) };
  }
  if (path.startsWith('/ClosingPrice/GetInstrmentsHistoryInDay/')) {
    const date = Number(path.split('/').pop());
    if ((state.dailyMode === 'missing' && date === refDate) || state.hiddenDailyDates.includes(date)) {
      return { status: 404, body: { error: 'daily file not published' } };
    }
    if (state.dailyMode === 'incomplete' && date === refDate) {
      return { status: 200, body: buildDailyHistoryPayload(date, { complete: false }) };
    }
    return { status: 200, body: buildDailyHistoryPayload(date, { complete: true }) };
  }
  if (path.startsWith('/ClosingPrice/GetClosingPriceInfo/')) {
    const code = decodeURIComponent(path.split('/').pop());
    const stock = findStock(code);
    if (!stock) return { status: 404, body: { error: 'instrument not found' } };
    return {
      status: 200,
      body:
        state.closingInfoMode === 'invalid'
          ? buildInvalidClosingPriceInfo(stock, refDate)
          : buildClosingPriceInfo(stock, refDate),
    };
  }
  if (path.startsWith('/ClosingPrice/GetClosingPriceDailyList/')) {
    const segments = path.split('/');
    const code = decodeURIComponent(segments[3]);
    const top = Number(segments[4] || 30);
    const stock = findStock(code);
    if (!stock) return { status: 404, body: { error: 'instrument not found' } };
    if (HALTED_STOCKS.some((item) => item.insCode === stock.insCode)) {
      const payload = buildHaltedPriceHistory(stock);
      return { status: 200, body: { closingPriceDaily: payload.closingPriceDaily.slice(0, top) } };
    }
    return { status: 200, body: closingDailyList(stock, top) };
  }
  if (path.startsWith('/ClientType/GetClientTypeHistory/')) {
    const code = decodeURIComponent(path.split('/').pop());
    return { status: 200, body: clientTypeHistoryPayload(code) };
  }
  if (path.startsWith('/ClientType/GetClientType/')) {
    const segments = path.split('/');
    const code = decodeURIComponent(segments[3]);
    return { status: 200, body: clientTypeTodayPayload(code) };
  }
  if (path.startsWith('/MarketData/GetInstrumentStateTop/')) {
    return { status: 200, body: buildInstrumentStateTopPayload() };
  }
  if (path.startsWith('/MarketData/GetStaticThreshold/')) {
    const segments = path.split('/');
    const code = decodeURIComponent(segments[3]);
    const date = Number(segments[4]);
    return { status: 200, body: staticThresholdPayload(code, date) };
  }
  if (path.startsWith('/MarketData/GetMarketOverview/')) {
    const variant = MARKET_OVERVIEW_VARIANTS[state.overview] || MARKET_OVERVIEW_VARIANTS.open;
    return { status: 200, body: variant };
  }
  if (path.startsWith('/Index/GetIndexB2History/')) {
    return { status: 200, body: indexHistoryPayload() };
  }
  if (path.startsWith('/Index/GetIndexB1LastAll/')) {
    return { status: 200, body: { indexB1LastAll: [] } };
  }
  if (path.startsWith('/BestLimits/')) {
    const segments = path.split('/');
    const code = decodeURIComponent(segments[2]);
    if (segments[3]) {
      const date = Number(segments[3]);
      return { status: 200, body: bestLimitsHistoryPayload(code, date) };
    }
    const stock = findStock(code);
    if (!stock) return { status: 404, body: { error: 'instrument not found' } };
    return { status: 200, body: { bestLimits: bestLimitsFor(stock) } };
  }
  return { status: 404, body: { error: 'unknown endpoint', path } };
}
