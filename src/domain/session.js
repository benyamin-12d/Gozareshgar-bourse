/**
 * ساخت رکورد جلسهٔ رسمی (از فایل روزانه) و انتخاب منبع نمایش بر اساس
 * وضعیت بازار و تاریخ جلسهٔ سرور.
 */

function hasStocks(session) {
  return Boolean(session && Array.isArray(session.stocks) && session.stocks.length > 0);
}

/**
 * ردیف‌های روزانه را با متادیتای اسنپ‌شات/کش قبلی (فقط سهام عادی) ادغام می‌کند.
 * تطبیق اصلی با insID/instrumentID است چون insCode در JSON روزانه ممکن است دقت عددی از دست بدهد.
 */
export function buildDailySessionStocks(rows, baseStocks = [], liveStocks = []) {
  const byInsID = new Map();
  const byInsCode = new Map();
  const addMeta = (stock) => {
    if (!stock) return;
    if (stock.insID) byInsID.set(String(stock.insID), stock);
    if (stock.insCode) byInsCode.set(String(stock.insCode), stock);
  };
  baseStocks.forEach(addMeta);
  liveStocks.forEach(addMeta);

  const stocks = [];
  const seen = new Set();
  for (const row of rows) {
    const meta =
      (row.insID && byInsID.get(String(row.insID))) ||
      (row.insCode && byInsCode.get(String(row.insCode))) ||
      null;
    if (!meta) continue;
    const insCode = String(meta.insCode || row.insCode || '').trim();
    if (!insCode || seen.has(insCode)) continue;
    const symbol = meta.symbol || row.symbol || '';
    if (!symbol) continue;
    seen.add(insCode);
    stocks.push({
      ...meta,
      insCode,
      insID: meta.insID || row.insID || '',
      symbol,
      name: meta.name || row.name || '',
      priceLast: row.priceLast > 0 ? row.priceLast : (meta.priceLast ?? 0),
      priceClose: row.priceClose > 0 ? row.priceClose : (meta.priceClose ?? 0),
      priceYesterday: row.priceYesterday > 0 ? row.priceYesterday : (meta.priceYesterday ?? 0),
      priceFirst: row.priceFirst > 0 ? row.priceFirst : (meta.priceFirst ?? 0),
      dayMax: row.dayMax > 0 ? row.dayMax : 0,
      dayMin: row.dayMin > 0 ? row.dayMin : 0,
      volume: row.volume,
      value: row.value,
      trades: row.trades,
      bestLimits: [],
      queueUnavailable: true,
    });
  }
  return stocks;
}

function buildLiveDisplay(live, { isLive, isPartial, isStale }) {
  const capturedAt = live.capturedAt || live.fetchedAt || null;
  return {
    tradeDate: Number(live.tradeDate) || null,
    source: 'live',
    isLive,
    isPartial,
    isStale,
    capturedAt,
    fetchedAt: live.fetchedAt || capturedAt,
    totalInstruments: live.totalInstruments ?? live.stocks.length,
    hasQueue: true,
    queueCapturedAt: capturedAt,
    stocks: live.stocks.map((stock) => ({ ...stock, queueUnavailable: false })),
  };
}

function buildDailyDisplay(daily, live) {
  const liveSame =
    live && hasStocks(live) && Number(live.tradeDate) === Number(daily.tradeDate) ? live : null;
  const liveByIns = new Map();
  const liveById = new Map();
  if (liveSame) {
    for (const stock of liveSame.stocks) {
      liveByIns.set(String(stock.insCode), stock);
      if (stock.insID) liveById.set(String(stock.insID), stock);
    }
  }
  let attachedQueue = false;
  const stocks = daily.stocks.map((stock) => {
    const liveStock =
      liveByIns.get(String(stock.insCode)) ||
      (stock.insID ? liveById.get(String(stock.insID)) : null) ||
      null;
    if (!liveStock) return { ...stock, bestLimits: [], queueUnavailable: true };
    attachedQueue = true;
    return {
      ...stock,
      bestLimits: Array.isArray(liveStock.bestLimits) ? liveStock.bestLimits : [],
      maxAllowed: liveStock.maxAllowed > 0 ? liveStock.maxAllowed : stock.maxAllowed,
      minAllowed: liveStock.minAllowed > 0 ? liveStock.minAllowed : stock.minAllowed,
      queueUnavailable: false,
    };
  });
  const queueCapturedAt =
    attachedQueue && liveSame ? liveSame.capturedAt || liveSame.fetchedAt || null : null;
  return {
    tradeDate: Number(daily.tradeDate) || null,
    source: 'daily',
    isLive: false,
    isPartial: false,
    isStale: false,
    capturedAt: queueCapturedAt,
    fetchedAt: daily.fetchedAt || null,
    totalInstruments: daily.totalInstruments ?? stocks.length,
    hasQueue: attachedQueue,
    queueCapturedAt,
    stocks,
  };
}

/**
 * تاریخ جلسهٔ مرجع برای نمایش در حالت غیرزنده.
 * marketActivityDEven ممکن است برای روزهای بدون معامله/منتشرنشده هم جلو برود؛
 * فقط وقتی آن را جلسهٔ آخر می‌گیریم که معامله/ارزش مثبت یا دادهٔ واقعی برای همان تاریخ موجود باشد.
 */
export function resolveSessionTargetDate({
  indexOverview = null,
  liveOpen = false,
  todayCompact = null,
  overviewTradeDate = null,
  dailySession = null,
  liveSession = null,
} = {}) {
  const overviewDate = Number(overviewTradeDate) > 0 ? Number(overviewTradeDate) : null;
  if (liveOpen) return overviewDate || Number(todayCompact) || null;
  const activityConfirmed =
    Number(indexOverview?.activityTrades) > 0 || Number(indexOverview?.activityValue) > 0;
  const sessionsHaveOverview =
    Boolean(overviewDate) &&
    ((hasStocks(dailySession) && Number(dailySession.tradeDate) === overviewDate) ||
      (hasStocks(liveSession) && Number(liveSession.tradeDate) === overviewDate));
  if (overviewDate && (activityConfirmed || sessionsHaveOverview)) return overviewDate;
  let latest = 0;
  if (hasStocks(dailySession)) latest = Math.max(latest, Number(dailySession.tradeDate) || 0);
  if (hasStocks(liveSession)) latest = Math.max(latest, Number(liveSession.tradeDate) || 0);
  if (latest > 0) return latest;
  return overviewDate || Number(todayCompact) || null;
}

/**
 * قیمت‌های پایانی جلسات قبل از جلسهٔ مرجع، از نزدیک‌ترین جلسه به قدیمی‌تر.
 * اگر فایل روزانهٔ یک تاریخ در دسترس نباشد (مثلاً دانلود آن ناموفق بوده و با روز
 * قدیمی‌تر جایگزین شده) از آن تاریخ عبور می‌کند تا یک روز جامانده کل تاریخچهٔ
 * قیمت سهم را از بین نبرد. ترتیب خروجی همان ترتیب نزولی تاریخ‌هاست.
 */
export function collectSessionCloses({ dates = [], closesByDate = null, refDate = null } = {}) {
  if (!closesByDate || typeof closesByDate.get !== 'function') return [];
  const list = Array.isArray(dates) ? dates : [];
  if (list.length < 2) return [];
  let startIndex = Number(refDate) > 0 ? list.findIndex((date) => Number(date) === Number(refDate)) : -1;
  if (startIndex < 0) startIndex = 0;
  const closes = [];
  for (let index = startIndex + 1; index < list.length; index += 1) {
    const close = Number(closesByDate.get(Number(list[index])));
    if (close > 0) closes.push(close);
  }
  return closes;
}

export const DAILY_FRESH_COVERAGE_RATIO = 0.6;
export const DAILY_PREVIOUS_COVERAGE_RATIO = 0.75;
export const DAILY_COMPLETENESS_MIN_EXPECTED = 30;

/**
 * آیا فایل رسمی روزانه به‌قدر کافی کامل است؟
 * - نمادهای متوقف از مبنای انتظار حذف می‌شوند.
 * - هر نماد غیرمتوقف واچ‌لیست باید در فایل باشد.
 * - بدون جلسهٔ کامل قبلی، حداقل ۶۰٪ مبنای متادیتا/کاتالوگ لازم است؛
 *   با جلسهٔ کامل قبلی، حداقل ۷۵٪ اندازهٔ آن جلسه.
 * فایل‌های خیلی کوچک (تست/دادهٔ محدود) فقط با قاعدهٔ واچ‌لیست سنجیده می‌شوند.
 */
/**
 * @param {{stocks?: any[], baseStocks?: any[], haltedCodes?: Iterable<string>, watchlistCodes?: string[], previousCompleteCount?: number, catalogActiveCount?: number, minExpected?: number}} [input]
 */
export function assessDailyCompleteness({
  stocks = [],
  baseStocks = [],
  haltedCodes = [],
  watchlistCodes = [],
  previousCompleteCount = 0,
  catalogActiveCount = 0,
  minExpected = DAILY_COMPLETENESS_MIN_EXPECTED,
} = {}) {
  const halted = new Set([...haltedCodes].map((code) => String(code)));
  for (const stock of baseStocks) {
    if (stock?.halted && stock.insCode) halted.add(String(stock.insCode));
  }
  const matched = new Set((stocks || []).map((stock) => String(stock?.insCode ?? '').trim()).filter(Boolean));
  const baseActive = new Set(
    (baseStocks || [])
      .map((stock) => {
        const code = String(stock?.insCode ?? '').trim();
        return code && !halted.has(code) ? code : null;
      })
      .filter(Boolean),
  );
  const previous = Number(previousCompleteCount) > 0 ? Math.floor(Number(previousCompleteCount)) : 0;
  const catalogCount = Number(catalogActiveCount) > 0 ? Math.floor(Number(catalogActiveCount)) : 0;
  const expectedCount = Math.max(baseActive.size, previous, catalogCount);
  const requiredRatio =
    previous > 0 && expectedCount <= previous ? DAILY_PREVIOUS_COVERAGE_RATIO : DAILY_FRESH_COVERAGE_RATIO;
  const missingWatchlist = [
    ...new Set((watchlistCodes || []).map((code) => String(code)).filter(Boolean)),
  ].filter((code) => !halted.has(code) && !matched.has(code));
  const coverage = expectedCount > 0 ? matched.size / expectedCount : 1;
  const countIncomplete =
    expectedCount >= Math.max(1, Number(minExpected) || 0) &&
    matched.size < Math.ceil(expectedCount * requiredRatio);
  const complete = missingWatchlist.length === 0 && !countIncomplete;
  return {
    complete,
    matchedCount: matched.size,
    expectedCount,
    requiredRatio,
    coverage,
    catalogActiveCount: catalogCount,
    previousCompleteCount: previous,
    missingWatchlist,
    reason: missingWatchlist.length > 0 ? 'watchlist_missing' : countIncomplete ? 'coverage_low' : null,
  };
}

/**
 * تعیین رکورد قابل نمایش:
 * - بازار باز: فقط اسنپ‌شات زندهٔ همان جلسه (تاریخ سرور)
 * - بازار بسته/پیش از بازگشایی: رکورد رسمی روزانهٔ همان جلسه (صف از ثبت زندهٔ همان جلسه)،
 *   وگرنه آخرین ثبت زندهٔ همان جلسه با برچسب ناقص، وگرنه قدیمی‌ترین/کهنه‌ترین موجود با برچسب.
 */
export function selectSessionDisplay({
  isOpen = false,
  serverTradeDate = null,
  liveSession = null,
  dailySession = null,
} = {}) {
  const target = Number(serverTradeDate) > 0 ? Number(serverTradeDate) : null;

  if (isOpen && hasStocks(liveSession) && (!target || Number(liveSession.tradeDate) === target)) {
    return buildLiveDisplay(liveSession, { isLive: true, isPartial: false, isStale: false });
  }

  if (target) {
    if (hasStocks(dailySession) && Number(dailySession.tradeDate) === target) {
      return buildDailyDisplay(dailySession, liveSession);
    }
    if (hasStocks(liveSession) && Number(liveSession.tradeDate) === target) {
      return buildLiveDisplay(liveSession, { isLive: false, isPartial: true, isStale: false });
    }
    if (hasStocks(dailySession) && Number(dailySession.tradeDate) < target) {
      return { ...buildDailyDisplay(dailySession, liveSession), isStale: true };
    }
    if (hasStocks(liveSession) && Number(liveSession.tradeDate) < target) {
      return buildLiveDisplay(liveSession, { isLive: false, isPartial: true, isStale: true });
    }
  }

  const candidates = [];
  if (hasStocks(dailySession)) candidates.push({ kind: 'daily', date: Number(dailySession.tradeDate) || 0 });
  if (hasStocks(liveSession)) candidates.push({ kind: 'live', date: Number(liveSession.tradeDate) || 0 });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.date - a.date || (a.kind === 'daily' ? -1 : 1));
  const best = candidates[0];
  const stale = target ? best.date !== target : false;
  if (best.kind === 'daily') return { ...buildDailyDisplay(dailySession, liveSession), isStale: stale };
  return buildLiveDisplay(liveSession, { isLive: false, isPartial: true, isStale: stale });
}
