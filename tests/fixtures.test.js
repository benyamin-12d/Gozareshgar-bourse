import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STOCKS,
  HALTED_STOCKS,
  MARKET_OVERVIEW_VARIANTS,
  REFERENCE_DATE,
  SECTORS,
  TRADING_DATES,
  bestLimitsHistoryPayload,
  buildClosingPriceInfo,
  buildDailyHistoryPayload,
  buildHaltedPriceHistory,
  buildInstrumentStateTopPayload,
  buildInvalidClosingPriceInfo,
  clientTypeHistoryPayload,
  clientTypeTodayPayload,
  indexHistoryPayload,
  instrumentInfoPayload,
  marketWatchPayload,
  sectorInstrumentInfo,
  staticThresholdPayload,
} from './e2e/fixtures/index.js';
import {
  extractTradingDates,
  normalizeClientHistory,
  normalizeClientToday,
  normalizeClosingInfoStock,
  normalizeDailySessionRows,
  normalizeIndexOverview,
  normalizeInstrumentInfo,
  normalizeMarketWatch,
  normalizePriceHistory,
} from '../src/domain/normalize.js';
import {
  assessDailyCompleteness,
  buildDailySessionStocks,
  selectSessionDisplay,
} from '../src/domain/session.js';
import {
  buildHaltedStockFromInfo,
  catalogVolumeStat,
  isHaltedState,
  latestInstrumentStates,
} from '../src/domain/catalog.js';
import { detectQueue } from '../src/domain/metrics.js';
import { computeQueueHistoryDay, normalizeStaticThreshold } from '../src/domain/queueHistory.js';

describe('E2E fixtures parse through normalizers', () => {
  it('normalizes the market watch and filters non-ordinary rows', () => {
    const payload = marketWatchPayload();
    expect(payload.marketwatch).toHaveLength(ACTIVE_STOCKS.length + 4);
    const { stocks, totalInstruments } = normalizeMarketWatch(payload);
    expect(totalInstruments).toBe(19);
    expect(stocks).toHaveLength(15);
    expect(stocks.map((stock) => stock.symbol)).not.toContain('صآگاس');
    expect(stocks.map((stock) => stock.symbol)).not.toContain('کیمیا');
    const bank = stocks.find((stock) => stock.symbol === 'وبملت');
    expect(detectQueue(bank).side).toBe('buy');
    expect(detectQueue(bank).volume).toBeGreaterThan(0);
    const saipa = stocks.find((stock) => stock.symbol === 'خساپا');
    expect(detectQueue(saipa).side).toBe('sell');
    expect(stocks.filter((stock) => stock.pe === null).map((stock) => stock.symbol)).toEqual(
      expect.arrayContaining(['ذوب', 'خپارس', 'وتجارت']),
    );
  });

  it('normalizes instrument info for every stock and keeps sectorPE=0 distinct from null', () => {
    for (const stock of ACTIVE_STOCKS) {
      const info = normalizeInstrumentInfo(instrumentInfoPayload(stock));
      expect(info).toMatchObject({
        insCode: stock.insCode,
        symbol: stock.symbol,
        sectorCode: stock.sectorCode,
      });
      expect(info.maxAllowed).toBeGreaterThan(0);
      expect(info.minAllowed).toBeGreaterThan(0);
    }
    const autoInfo = normalizeInstrumentInfo(sectorInstrumentInfo('33'));
    expect(autoInfo.sectorPERaw).toBe(0);
    expect(autoInfo.sectorPE).toBeNull();
    expect(SECTORS['33'].sectorPE).toBe(0);
  });

  it('normalizes all market overview variants', () => {
    for (const [name, payload] of Object.entries(MARKET_OVERVIEW_VARIANTS)) {
      const overview = normalizeIndexOverview(payload);
      expect(overview, name).not.toBeNull();
      expect(overview.value).toBeGreaterThan(0);
      if (name === 'staleClosed') {
        expect(overview.tradeDate).toBe(20261224);
        expect(overview.activityTrades).toBe(0);
      } else {
        expect(overview.tradeDate).toBe(REFERENCE_DATE);
      }
    }
  });

  it('extracts trading dates and index history consistently', () => {
    const dates = extractTradingDates(indexHistoryPayload(), 130);
    expect(dates).toEqual(TRADING_DATES);
    expect(dates[0]).toBe(REFERENCE_DATE);
  });

  it('builds complete and incomplete daily sessions and assesses completeness', () => {
    const { stocks: meta } = normalizeMarketWatch(marketWatchPayload());
    const completeRows = normalizeDailySessionRows(buildDailyHistoryPayload(REFERENCE_DATE));
    const incompleteRows = normalizeDailySessionRows(
      buildDailyHistoryPayload(REFERENCE_DATE, { complete: false }),
    );
    expect(completeRows).toHaveLength(15);
    expect(incompleteRows).toHaveLength(3);
    const completeStocks = buildDailySessionStocks(completeRows, meta, []);
    expect(completeStocks).toHaveLength(15);
    const assessment = assessDailyCompleteness({
      stocks: completeStocks,
      baseStocks: meta,
      previousCompleteCount: 15,
      watchlistCodes: [ACTIVE_STOCKS[0].insCode],
    });
    expect(assessment.complete).toBe(true);
    const incompleteStocks = buildDailySessionStocks(incompleteRows, meta, []);
    const incomplete = assessDailyCompleteness({
      stocks: incompleteStocks,
      baseStocks: meta,
      previousCompleteCount: 15,
      watchlistCodes: [ACTIVE_STOCKS[0].insCode],
      minExpected: 10,
    });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.reason).toBe('coverage_low');
    const missingWatch = assessDailyCompleteness({
      stocks: incompleteStocks,
      baseStocks: meta,
      previousCompleteCount: 15,
      watchlistCodes: [ACTIVE_STOCKS[10].insCode],
    });
    expect(missingWatch.complete).toBe(false);
    expect(missingWatch.reason).toBe('watchlist_missing');
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: REFERENCE_DATE,
      dailySession: { tradeDate: REFERENCE_DATE, stocks: completeStocks },
      liveSession: null,
    });
    expect(display).toMatchObject({ source: 'daily', isLive: false, isStale: false });
  });

  it('normalizes closing info valid/invalid variants', () => {
    const stock = ACTIVE_STOCKS[0];
    const valid = normalizeClosingInfoStock(buildClosingPriceInfo(stock, REFERENCE_DATE), {
      date: REFERENCE_DATE,
      baseStock: { insCode: stock.insCode, symbol: stock.symbol, name: stock.name },
    });
    expect(valid).toMatchObject({ closingInfoApplied: true, priceClose: stock.priceClose });
    expect(
      normalizeClosingInfoStock(buildInvalidClosingPriceInfo(stock, REFERENCE_DATE), {
        date: REFERENCE_DATE,
        baseStock: { insCode: stock.insCode, symbol: stock.symbol },
      }),
    ).toBeNull();
  });

  it('normalizes client-type today/history fixtures', () => {
    for (const stock of ACTIVE_STOCKS.slice(0, 3)) {
      const today = normalizeClientToday(clientTypeTodayPayload(stock.insCode), {
        insCode: stock.insCode,
        vwap: stock.priceLast,
        date: REFERENCE_DATE,
        fallbackPrice: stock.priceClose,
      });
      expect(today.estimated).toBe(false);
      expect(today.buyLegalValue).toBeGreaterThan(0);
      const history = normalizeClientHistory(clientTypeHistoryPayload(stock.insCode));
      expect(history.length).toBe(25);
      expect(history[0].date).toBe(REFERENCE_DATE);
    }
  });

  it('normalizes queue threshold/history fixtures and detects historical queues', () => {
    const bank = ACTIVE_STOCKS.find((stock) => stock.symbol === 'وبملت');
    const threshold = normalizeStaticThreshold(
      staticThresholdPayload(bank.insCode, REFERENCE_DATE),
      REFERENCE_DATE,
    );
    expect(threshold).toEqual({ maxAllowed: 1050, minAllowed: 950 });
    const result = computeQueueHistoryDay(
      bestLimitsHistoryPayload(bank.insCode, REFERENCE_DATE),
      threshold.maxAllowed,
      threshold.minAllowed,
    );
    expect(result.buyPeak).toBeGreaterThan(0);
    expect(result.buyEpisodes).toBeGreaterThanOrEqual(1);
    expect(result.empty).toBe(false);
    const other = ACTIVE_STOCKS.find((stock) => stock.symbol === 'فولاد');
    const otherThreshold = normalizeStaticThreshold(
      staticThresholdPayload(other.insCode, REFERENCE_DATE),
      REFERENCE_DATE,
    );
    const rest = computeQueueHistoryDay(
      bestLimitsHistoryPayload(other.insCode, REFERENCE_DATE),
      otherThreshold.maxAllowed,
      otherThreshold.minAllowed,
    );
    expect(rest.buyPeak).toBe(0);
    expect(rest.sellPeak).toBe(0);
  });

  it('builds halted catalog stocks with P/E, volume average and closes', () => {
    const payload = buildInstrumentStateTopPayload();
    const states = latestInstrumentStates(payload);
    expect(states.size).toBe(3);
    for (const halted of HALTED_STOCKS) {
      const info = normalizeInstrumentInfo(instrumentInfoPayload(halted));
      info.insCode = halted.insCode;
      const state = states.get(halted.insCode);
      expect(isHaltedState(state)).toBe(true);
      const historyRows = normalizePriceHistory(buildHaltedPriceHistory(halted));
      expect(historyRows.length).toBe(40);
      const stock = buildHaltedStockFromInfo(info, historyRows, {
        haltedSince: state.dEven,
        haltedTitle: state.cEtavalTitle,
        symbol: state.lVal18AFC,
        name: state.lVal30,
      });
      expect(stock).not.toBeNull();
      expect(stock.halted).toBe(true);
      expect(stock.symbol).toBe(halted.symbol);
      expect(stock.pe).toBeGreaterThan(0);
      expect(stock.lastTradeDate).toBe(halted.haltedSince);
      expect(catalogVolumeStat(stock, 20).days).toBe(20);
      expect(stock.catalogCloses.length).toBeGreaterThan(10);
    }
  });
});
