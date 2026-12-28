import { normalizePersianText, parseNumberInput, toEnglishDigits } from '../utils/format.js';

export const ORDINARY_YVALS = new Set([300, 303, 309, 313]);
export const ORDINARY_FLOWS = new Set([1, 2, 4]);
export const EXCLUDED_TAL_BOARDS = new Set(['F3', 'G3', 'U3']);

export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const parsed = parseNumberInput(value);
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

export function normalizeSectorCode(value) {
  const text = toEnglishDigits(String(value ?? '')).trim();
  if (!text) return '';
  if (/^\d+$/.test(text)) return String(Number(text));
  return text;
}

export function normalizeSymbol(value) {
  return normalizePersianText(value).replace(/\s+/g, '');
}

export function pickBoard(row) {
  if (!row || typeof row !== 'object') return '';
  return String(row.cGrValCot ?? row.cgrValCot ?? '').trim();
}

export function isOrdinaryStock(row) {
  if (!row || typeof row !== 'object') return false;
  const yVal = Number(row.yVal);
  const flow = Number(row.flow);
  const board = pickBoard(row).toUpperCase();
  return ORDINARY_YVALS.has(yVal) && ORDINARY_FLOWS.has(flow) && !EXCLUDED_TAL_BOARDS.has(board);
}

const PRICE_TOLERANCE = 0.011;

function positiveNumber(value) {
  const num = toNumber(value);
  return num !== null && num > 0 ? num : null;
}

function hasValidPriceRange(min, max) {
  return min !== null && max !== null && min > 0 && max > 0 && max >= min - PRICE_TOLERANCE;
}

/**
 * آیا قیمت در بازهٔ معاملاتی روز (کف/سقف معاملات همان روز) قرار دارد؟
 * اگر بازه در پاسخ موجود نباشد، فقط مثبت بودن قیمت کافی است.
 */
export function isPriceInDayRange(value, dayMin, dayMax) {
  const price = positiveNumber(value);
  if (price === null) return false;
  const min = positiveNumber(dayMin);
  const max = positiveNumber(dayMax);
  if (!hasValidPriceRange(min, max)) return true;
  return price >= min - PRICE_TOLERANCE && price <= max + PRICE_TOLERANCE;
}

/**
 * قیمت آخرین معامله را اعتبارسنجی می‌کند. بعضی روزها (مثلاً روزهای صف خرید/سقف)
 * فیلد pDrCotVal/pdv مقدار کهنه یا خارج از بازهٔ معاملاتی همان روز برمی‌گرداند؛
 * در این حالت به قیمت پایانی معتبر برمی‌گردیم.
 */
export function reconcileLastPrice({ last, close, dayMin, dayMax }) {
  const lastNum = toNumber(last);
  const closeNum = toNumber(close);
  const min = positiveNumber(dayMin);
  const max = positiveNumber(dayMax);
  if (isPriceInDayRange(lastNum, min, max)) return lastNum;
  if (inTradingRangeForFallback(closeNum, min, max)) return closeNum;
  if (closeNum !== null && closeNum > 0) return closeNum;
  if (lastNum !== null && lastNum > 0) return lastNum;
  return 0;
}

function inTradingRangeForFallback(value, min, max) {
  if (!(value > 0)) return false;
  if (!hasValidPriceRange(min, max)) return true;
  return value >= min - PRICE_TOLERANCE && value <= max + PRICE_TOLERANCE;
}

/**
 * حجم، ارزش و تعداد معاملات را پاک‌سازی و از نظر صفر/منفی/ناسازگاری یکدست می‌کند.
 * روز بدون معامله باید هر سه صفر باشند؛ اگر حجم مثبت و ارزش صفر بود، ارزش با قیمت مرجع تخمین زده می‌شود.
 */
export function sanitizeTradeTotals({ volume, value, trades, referencePrice }) {
  const rawVolume = toNumber(volume);
  const rawValue = toNumber(value);
  const rawTrades = toNumber(trades);
  const price = positiveNumber(referencePrice) ?? 0;
  const safeVolume = rawVolume !== null && rawVolume > 0 ? rawVolume : 0;
  if (!(safeVolume > 0)) return { volume: 0, value: 0, trades: 0 };
  let safeValue = rawValue !== null && rawValue > 0 ? rawValue : 0;
  if (!(safeValue > 0) && price > 0) safeValue = Math.round(safeVolume * price);
  const safeTrades = rawTrades !== null && rawTrades > 0 ? Math.round(rawTrades) : 0;
  return { volume: safeVolume, value: safeValue, trades: safeTrades };
}

function normalizeBestLimits(rawLimits) {
  if (!Array.isArray(rawLimits)) return [];
  return rawLimits
    .map((level) => ({
      level: Number(level.n ?? level.number ?? 0),
      bidQty: toNumber(level.qmd ?? level.qTitMeDem) ?? 0,
      bidPrice: toNumber(level.pmd ?? level.pMeDem) ?? 0,
      askQty: toNumber(level.qmo ?? level.qTitMeOf) ?? 0,
      askPrice: toNumber(level.pmo ?? level.pMeOf) ?? 0,
    }))
    .filter((level) => Number.isFinite(level.level))
    .sort((a, b) => a.level - b.level);
}

export function normalizeStockRow(row) {
  const peValue = toNumber(row.pe);
  const flow = Number(row.flow);
  const dayMin = positiveNumber(row.pmn) ?? 0;
  const dayMax = positiveNumber(row.pmx) ?? 0;
  const priceClose = positiveNumber(row.pcl) ?? 0;
  const priceLast = reconcileLastPrice({
    last: row.pdv,
    close: priceClose,
    dayMin,
    dayMax,
  });
  const priceFirstRaw = positiveNumber(row.pf) ?? 0;
  const priceFirst = isPriceInDayRange(priceFirstRaw, dayMin, dayMax)
    ? priceFirstRaw
    : priceClose || priceLast;
  const totals = sanitizeTradeTotals({
    volume: row.qtj,
    value: row.qtc,
    trades: row.ztt,
    referencePrice: priceClose || priceLast,
  });
  return {
    insCode: String(row.insCode ?? '').trim(),
    symbol: normalizeSymbol(row.lVal18AFC ?? row.lva ?? ''),
    name: normalizePersianText(row.lVal30 ?? row.lvc ?? ''),
    insID: String(row.insID ?? '').trim(),
    priceLast,
    priceClose,
    priceYesterday: positiveNumber(row.py) ?? 0,
    priceFirst,
    dayMax,
    dayMin,
    maxAllowed: toNumber(row.pMax),
    minAllowed: toNumber(row.pMin),
    volume: totals.volume,
    value: totals.value,
    trades: totals.trades,
    pe: peValue !== null && peValue > 0 ? peValue : null,
    eps: toNumber(row.eps),
    shares: toNumber(row.ztd),
    sectorCode: normalizeSectorCode(row.csv),
    yVal: Number(row.yVal),
    flow: Number.isFinite(flow) ? flow : 0,
    board: pickBoard(row),
    bestLimits: normalizeBestLimits(row.blDs),
    sectorName: '',
    sectorPe: null,
    sectorPeEstimated: false,
  };
}

export function normalizeMarketWatch(payload) {
  const rows = Array.isArray(payload?.marketwatch) ? payload.marketwatch : [];
  const seen = new Set();
  const stocks = [];
  for (const row of rows) {
    if (!isOrdinaryStock(row)) continue;
    const normalized = normalizeStockRow(row);
    if (!normalized.insCode || !normalized.symbol || seen.has(normalized.insCode)) continue;
    seen.add(normalized.insCode);
    stocks.push(normalized);
  }
  return { stocks, totalInstruments: rows.length };
}

export function normalizeInstrumentInfo(payload) {
  const info = payload?.instrumentInfo;
  if (!info) return null;
  const eps = info.eps ?? {};
  const threshold = info.staticThreshold ?? {};
  const sectorPeRaw = toNumber(eps.sectorPE);
  return {
    insCode: String(info.insCode ?? '').trim(),
    insID: String(info.instrumentID ?? info.insID ?? '').trim(),
    symbol: normalizeSymbol(info.lVal18AFC ?? ''),
    name: normalizePersianText(info.lVal30 ?? ''),
    sectorCode: normalizeSectorCode(info.sector?.cSecVal ?? ''),
    sectorName: normalizePersianText(info.sector?.lSecVal ?? ''),
    sectorPERaw: sectorPeRaw,
    sectorPE: sectorPeRaw !== null && sectorPeRaw > 0 ? sectorPeRaw : null,
    estimatedEPS: toNumber(eps.estimatedEPS),
    epsValue: toNumber(eps.epsValue),
    psr: toNumber(eps.psr),
    maxAllowed: toNumber(threshold.psGelStaMax),
    minAllowed: toNumber(threshold.psGelStaMin),
    monthlyAvgVolume: toNumber(info.qTotTran5JAvg),
    shares: toNumber(info.zTitad),
    yVal: toNumber(info.yVal),
    flow: toNumber(info.flow),
    board: pickBoard(info),
  };
}

export function normalizePriceHistory(payload) {
  const rows = Array.isArray(payload?.closingPriceDaily) ? payload.closingPriceDaily : [];
  return rows
    .map((row) => {
      const min = positiveNumber(row.priceMin) ?? 0;
      const max = positiveNumber(row.priceMax) ?? 0;
      const close = positiveNumber(row.pClosing) ?? 0;
      const last = reconcileLastPrice({ last: row.pDrCotVal, close, dayMin: min, dayMax: max });
      const priceClose = close > 0 ? close : last;
      const totals = sanitizeTradeTotals({
        volume: row.qTotTran5J,
        value: row.qTotCap,
        trades: row.zTotTran,
        referencePrice: priceClose || last,
      });
      return {
        date: Number(row.dEven),
        close: priceClose,
        last,
        yesterday: positiveNumber(row.priceYesterday) ?? 0,
        volume: totals.volume,
        value: totals.value,
        trades: totals.trades,
        min,
        max,
      };
    })
    .filter((row) => Number.isFinite(row.date) && row.date > 0)
    .sort((a, b) => b.date - a.date);
}

function clientRecordFromHistory(row) {
  return {
    date: Number(row.recDate),
    buyIndividualValue: toNumber(row.buy_I_Value),
    buyIndividualCount: toNumber(row.buy_I_Count) ?? 0,
    buyIndividualVolume: toNumber(row.buy_I_Volume) ?? 0,
    sellIndividualValue: toNumber(row.sell_I_Value),
    sellIndividualCount: toNumber(row.sell_I_Count) ?? 0,
    sellIndividualVolume: toNumber(row.sell_I_Volume) ?? 0,
    buyLegalValue: toNumber(row.buy_N_Value),
    sellLegalValue: toNumber(row.sell_N_Value),
    estimated: false,
  };
}

export function normalizeClientHistory(payload) {
  const rows = Array.isArray(payload?.clientType) ? payload.clientType : [];
  const byDate = new Map();
  for (const row of rows) {
    const record = clientRecordFromHistory(row);
    if (!Number.isFinite(record.date) || record.date <= 0) continue;
    if (!byDate.has(record.date)) byDate.set(record.date, record);
  }
  return [...byDate.values()].sort((a, b) => b.date - a.date);
}

export function normalizeClientToday(payload, { insCode, vwap, date, fallbackPrice }) {
  const data = payload?.clientType;
  if (!data) return null;
  const buyVolume = toNumber(data.buy_I_Volume) ?? 0;
  const sellVolume = toNumber(data.sell_I_Volume) ?? 0;
  const buyCount = toNumber(data.buy_CountI ?? data.buy_I_Count) ?? 0;
  const sellCount = toNumber(data.sell_CountI ?? data.sell_I_Count) ?? 0;
  if (buyVolume <= 0 && sellVolume <= 0 && buyCount <= 0 && sellCount <= 0) return null;
  const price = (toNumber(vwap) ?? 0) > 0 ? toNumber(vwap) : (toNumber(fallbackPrice) ?? 0);
  const buyValueRaw = toNumber(data.buy_I_Value);
  const sellValueRaw = toNumber(data.sell_I_Value);
  const hasBuyValue = buyValueRaw !== null && buyValueRaw > 0;
  const hasSellValue = sellValueRaw !== null && sellValueRaw > 0;
  const buyDerived = !hasBuyValue && buyVolume > 0;
  const sellDerived = !hasSellValue && sellVolume > 0;
  return {
    date: Number(date),
    insCode: String(insCode ?? ''),
    buyIndividualValue: hasBuyValue ? buyValueRaw : buyVolume * price,
    buyIndividualCount: buyCount,
    buyIndividualVolume: buyVolume,
    sellIndividualValue: hasSellValue ? sellValueRaw : sellVolume * price,
    sellIndividualCount: sellCount,
    sellIndividualVolume: sellVolume,
    buyLegalValue: toNumber(data.buy_N_Value),
    sellLegalValue: toNumber(data.sell_N_Value),
    estimated: buyDerived || sellDerived,
  };
}

export function normalizeIndexOverview(payload, fetchedAt = new Date().toISOString()) {
  const overview = payload?.marketOverview;
  if (!overview) return null;
  const value = toNumber(overview.indexLastValue);
  const change = toNumber(overview.indexChange) ?? 0;
  const previous = (value ?? 0) - change;
  return {
    value,
    change,
    changePct: previous > 0 && value !== null ? (change / previous) * 100 : null,
    marketState: String(overview.marketState ?? ''),
    marketStateTitle: normalizePersianText(overview.marketStateTitle ?? ''),
    tradeDate: Number(overview.marketActivityDEven ?? 0) || null,
    activityTrades: toNumber(overview.marketActivityZTotTran) ?? 0,
    activityValue: toNumber(overview.marketActivityQTotCap) ?? 0,
    updatedAt: fetchedAt,
  };
}

export function extractTradingDates(payload, limit = 130) {
  const rows = Array.isArray(payload?.indexB2) ? payload.indexB2 : [];
  const dates = new Set();
  for (const row of rows) {
    const date = Number(row.dEven);
    if (Number.isFinite(date) && date > 0) dates.add(date);
  }
  return [...dates].sort((a, b) => b - a).slice(0, limit);
}

export function extractDailyVolumes(payload, date) {
  const rows = Array.isArray(payload?.closingPriceDailyHistoryWithInstDetails)
    ? payload.closingPriceDailyHistoryWithInstDetails
    : [];
  const entries = [];
  for (const row of rows) {
    const insCode = String(row.insCode ?? '').trim();
    if (!insCode) continue;
    const instrumentId = String(row.instrumentID ?? row.insID ?? '').trim();
    const volume = toNumber(row.qTotTran5J) ?? 0;
    const closeRaw = toNumber(row.pClosing ?? row.pcl ?? row.priceClosing ?? row.close);
    const close = closeRaw !== null && closeRaw > 0 ? closeRaw : null;
    if (volume <= 0 && close === null) continue;
    entries.push([insCode, Number(date), volume > 0 ? volume : 0, close, instrumentId]);
  }
  return entries;
}

/**
 * ردیف‌های فایل تاریخچهٔ روزانهٔ کل بازار را برای ساخت رکورد جلسهٔ بسته نرمال می‌کند.
 * این فایل فاقد اطلاعات صنعت/P/E/نوع ابزار است؛ متادیتا از اسنپ‌شات/کش قبلی می‌آید.
 */
/**
 * نرمال‌سازی پاسخ GetClosingPriceInfo/{insCode} به‌عنوان دادهٔ پایانی تک‌نماد
 * (fallback وقتی فایل رسمی روزانه هنوز منتشر نشده). فقط برای همان تاریخ جلسه و
 * با محافظت در برابر دادهٔ ریست‌شده (حجم/ارزش/تعداد صفر در حالی که ثبت زندهٔ همان روز داده داشته).
 */
/**
 * @param {any} payload
 * @param {{date: number, baseStock?: any, previousStock?: any, previousDate?: number|null, watchlistRow?: any}} options
 */
export function normalizeClosingInfoStock(
  payload,
  {
    date,
    baseStock = null,
    previousStock = null,
    previousDate = null,
    watchlistRow = null,
  } = /** @type {any} */ ({}),
) {
  const info = payload?.closingPriceInfo;
  if (!info || typeof info !== 'object') return null;
  const targetDate = Number(date);
  if (!(targetDate > 0) || Number(info.dEven) !== targetDate) return null;
  const close = positiveNumber(info.pClosing);
  const priceYesterday = positiveNumber(info.priceYesterday);
  if (close === null || priceYesterday === null) return null;
  const dayMin = positiveNumber(info.priceMin);
  const dayMax = positiveNumber(info.priceMax);
  const rangeValid = hasValidPriceRange(dayMin, dayMax);
  const priceLast = reconcileLastPrice({
    last: info.pDrCotVal,
    close,
    dayMin: rangeValid ? dayMin : null,
    dayMax: rangeValid ? dayMax : null,
  });
  const firstRaw = positiveNumber(info.priceFirst);
  const priceFirst = isPriceInDayRange(firstRaw, dayMin, dayMax) ? firstRaw : close;
  const totals = sanitizeTradeTotals({
    volume: info.qTotTran5J,
    value: info.qTotCap,
    trades: info.zTotTran,
    referencePrice: close,
  });
  if (previousStock && Number(previousDate) === targetDate) {
    const hadLiveData =
      Number(previousStock.volume) > 0 || Number(previousStock.value) > 0 || Number(previousStock.trades) > 0;
    const allZeroNow = !(totals.volume > 0) && !(totals.value > 0) && !(totals.trades > 0);
    if (hadLiveData && allZeroNow) return null;
  }
  const base = baseStock && typeof baseStock === 'object' ? baseStock : {};
  const symbol = base.symbol || normalizeSymbol(watchlistRow?.symbol ?? '');
  if (!symbol) return null;
  const name = base.name || normalizePersianText(watchlistRow?.name ?? '');
  return {
    ...base,
    insCode: String(base.insCode || watchlistRow?.ins_code || '').trim(),
    symbol,
    name,
    priceLast: priceLast > 0 ? priceLast : close,
    priceClose: close,
    priceYesterday,
    priceFirst,
    dayMax: rangeValid ? dayMax : close,
    dayMin: rangeValid ? dayMin : close,
    volume: totals.volume,
    value: totals.value,
    trades: totals.trades,
    closingInfoApplied: true,
    closingInfoDate: targetDate,
  };
}

export function normalizeDailySessionRows(payload) {
  const rows = Array.isArray(payload?.closingPriceDailyHistoryWithInstDetails)
    ? payload.closingPriceDailyHistoryWithInstDetails
    : [];
  const result = [];
  for (const row of rows) {
    const insCode = String(row.insCode ?? '').trim();
    const insID = String(row.instrumentID ?? row.insID ?? '').trim();
    if (!insCode && !insID) continue;
    const priceMin = positiveNumber(row.priceMin);
    const priceMax = positiveNumber(row.priceMax);
    const hasRange = hasValidPriceRange(priceMin, priceMax);
    const closeRaw = positiveNumber(row.pClosing);
    const lastRaw = positiveNumber(row.pDrCotVal);
    const volumeRaw = toNumber(row.qTotTran5J);
    const valueRaw = toNumber(row.qTotCap);
    const vwap =
      volumeRaw !== null && volumeRaw > 0 && valueRaw !== null && valueRaw > 0 ? valueRaw / volumeRaw : null;
    let priceLast;
    if (isPriceInDayRange(lastRaw, priceMin, priceMax)) {
      priceLast = lastRaw;
    } else if (isPriceInDayRange(closeRaw, priceMin, priceMax)) {
      priceLast = closeRaw;
    } else if (isPriceInDayRange(vwap, priceMin, priceMax)) {
      priceLast = vwap;
    } else if (closeRaw !== null) {
      priceLast = closeRaw;
    } else if (lastRaw !== null) {
      priceLast = lastRaw;
    } else if (vwap !== null && vwap > 0) {
      priceLast = vwap;
    } else {
      priceLast = 0;
    }
    const priceClose = closeRaw !== null ? closeRaw : priceLast;
    if (!(priceLast > 0)) priceLast = priceClose;
    if (!(priceClose > 0)) continue;
    const firstRaw = positiveNumber(row.priceFirst);
    const priceFirst = isPriceInDayRange(firstRaw, priceMin, priceMax) ? firstRaw : priceClose;
    const totals = sanitizeTradeTotals({
      volume: row.qTotTran5J,
      value: row.qTotCap,
      trades: row.zTotTran,
      referencePrice: priceClose || priceLast,
    });
    result.push({
      insCode,
      insID,
      symbol: normalizeSymbol(row.lVal18AFC ?? row.lva ?? ''),
      name: normalizePersianText(row.lVal30 ?? row.lvc ?? ''),
      priceLast,
      priceClose,
      priceYesterday: positiveNumber(row.priceYesterday) ?? 0,
      priceFirst,
      dayMax: hasRange ? priceMax : priceClose,
      dayMin: hasRange ? priceMin : priceClose,
      volume: totals.volume,
      value: totals.value,
      trades: totals.trades,
    });
  }
  return result;
}
