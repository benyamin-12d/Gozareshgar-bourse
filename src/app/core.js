import { getTehranCompact, isSameTehranDay, resolveMarketStatus } from '../domain/marketTime.js';
import { collectSessionCloses } from '../domain/session.js';
import { buildQueueWindowDates } from '../domain/queueHistory.js';
import { normalizeSymbol } from '../domain/normalize.js';

/**
 * @param {{store: any, state: any, isOnline?: () => boolean}} options
 */
export function createCore({ store, state, isOnline: onlineOverride }) {
  const isOnline =
    typeof onlineOverride === 'function'
      ? onlineOverride
      : () => typeof navigator === 'undefined' || navigator.onLine !== false;

  function isFreshToday(isoDate) {
    if (!isoDate) return false;
    return isSameTehranDay(isoDate, state.now);
  }

  function storageErrorMessage(error) {
    const raw = error?.message || '';
    if (/quota|storage|space|sqlite_full|disk|full/i.test(raw)) {
      return 'ذخیره‌سازی محلی ناموفق بود؛ فضای مرورگر تمام شده یا در حالت مرور خصوصی (به‌ویژه در iOS) در دسترس نیست.';
    }
    return raw ? `خطا در ذخیره‌سازی محلی: ${raw}` : 'خطا در ذخیره‌سازی محلی رخ داد.';
  }

  async function runPool(items, limit, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        await worker(items[index], index);
      }
    });
    await Promise.all(runners);
  }

  function setStocks(stocks) {
    const byInsId = new Map();
    for (const stock of stocks) {
      if (stock.insID) byInsId.set(String(stock.insID), String(stock.insCode));
    }
    store.setState({
      stocks,
      stocksByIns: new Map(stocks.map((stock) => [String(stock.insCode), stock])),
      stocksBySymbol: new Map(stocks.map((stock) => [normalizeSymbol(stock.symbol), stock])),
      insCodeByInsID: byInsId,
    });
  }

  function resolveStock(row) {
    if (!row) return null;
    if (row.ins_code) {
      const byCode = state.stocksByIns.get(String(row.ins_code));
      if (byCode) return byCode;
    }
    return state.stocksBySymbol.get(normalizeSymbol(row.symbol)) || null;
  }

  function getSessionDate() {
    return (
      state.sessionInfo?.tradeDate ||
      state.marketIndex?.tradeDate ||
      state.tradingDates[0] ||
      getTehranCompact(state.now)
    );
  }

  function resolveWatchlistInsCode(row, stocks = state.stocks) {
    if (!row) return '';
    if (row.ins_code) return String(row.ins_code);
    const symbol = normalizeSymbol(row.symbol || '');
    if (!symbol) return '';
    const listed = (stocks || []).find((stock) => normalizeSymbol(stock.symbol) === symbol);
    if (listed) return String(listed.insCode);
    const known = state.stocksBySymbol.get(symbol);
    if (known) return String(known.insCode);
    return '';
  }

  function getServerTradeDate() {
    const fromSession = Number(state.sessionInfo?.tradeDate);
    if (fromSession > 0) return fromSession;
    const fromOverview = Number(state.marketIndex?.tradeDate);
    if (fromOverview > 0) return fromOverview;
    const fromDates = Number(state.tradingDates[0]);
    return fromDates > 0 ? fromDates : null;
  }

  function fallbackLocalStatus(now = state.now) {
    return resolveMarketStatus({ overview: null, now });
  }
  function getSessionCloses(insCode) {
    const byDate = state.closeMap.get(String(insCode));
    if (!byDate) return null;
    const closes = collectSessionCloses({
      dates: state.tradingDates,
      closesByDate: byDate,
      refDate: getSessionDate(),
    });
    return closes.length > 0 ? closes : null;
  }

  function getQueueWindow(sessionDate = getSessionDate()) {
    const days = Math.max(1, Math.floor(Number(state.settings.queue_history_days) || 30));
    const dates = buildQueueWindowDates(state.tradingDates, sessionDate, days);
    const startDate = dates.length ? Number(dates[dates.length - 1]) : null;
    return { dates, days, startDate, total: dates.length };
  }

  function queueStatsKey(insCode, side, sessionDate, startDate) {
    return `${insCode}|${side}|${sessionDate}|${state.settings.queue_history_days}|${startDate ?? ''}`;
  }
  function markStaleOpenStatus(status) {
    if (!status?.isOpen) return status;
    return {
      ...status,
      code: 'closed',
      label: 'بسته',
      isOpen: false,
      isPreOpen: false,
      reason: 'جلسهٔ امروز در سرور آغاز نشده است',
    };
  }

  function computeLiveOpen(status, serverTradeDate, todayCompact) {
    if (!status?.isOpen) return false;
    if (serverTradeDate && Number(serverTradeDate) !== Number(todayCompact)) return false;
    return true;
  }
  return {
    isOnline,
    isFreshToday,
    storageErrorMessage,
    runPool,
    setStocks,
    resolveStock,
    getSessionDate,
    resolveWatchlistInsCode,
    getServerTradeDate,
    fallbackLocalStatus,
    getSessionCloses,
    getQueueWindow,
    queueStatsKey,
    markStaleOpenStatus,
    computeLiveOpen,
  };
}
