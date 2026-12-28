export const QUEUE_WINDOW_START_SECONDS = 8 * 3600 + 30 * 60;
export const QUEUE_WINDOW_END_SECONDS = 12 * 3600 + 35 * 60;
const PRICE_EPS = 0.011;

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value) {
  const parsed = num(value);
  return parsed !== null && parsed > 0 ? parsed : 0;
}

/**
 * تبدیل hEven تی‌اس‌ای‌ام‌سی (مثل 60127 = 06:01:27 یا 84501 = 08:45:01) به ثانیهٔ روز.
 */
export function parseHhmmss(value) {
  const raw = num(value);
  if (raw === null || raw < 0) return null;
  const h = Math.floor(raw / 10000);
  const m = Math.floor((raw % 10000) / 100);
  const s = Math.floor(raw % 100);
  if (h > 23 || m > 59 || s > 59) return null;
  return h * 3600 + m * 60 + s;
}

/**
 * پنجرهٔ N روز معاملاتی قبل از جلسهٔ مرجع (بدون خود جلسهٔ مرجع)، نزولی.
 */
export function buildQueueWindowDates(tradingDates, sessionDate, days = 30) {
  const limit = Math.max(1, Math.floor(Number(days) || 30));
  const session = Number(sessionDate);
  const values = [];
  const seen = new Set();
  for (const raw of Array.isArray(tradingDates) ? tradingDates : []) {
    const date = Number(raw);
    if (!Number.isFinite(date) || date <= 0 || seen.has(date)) continue;
    seen.add(date);
    if (Number.isFinite(session) && session > 0 && date >= session) continue;
    values.push(date);
  }
  values.sort((a, b) => b - a);
  return values.slice(0, limit);
}

export function normalizeStaticThreshold(payload, date) {
  const rows = Array.isArray(payload?.staticThreshold) ? payload.staticThreshold : [];
  const target = Number(date);
  const match = rows.find((row) => Number(row?.dEven) === target) || null;
  if (!match) return null;
  const maxAllowed = positive(match.psGelStaMax);
  const minAllowed = positive(match.psGelStaMin);
  if (!(maxAllowed > 0) || !(minAllowed > 0)) return null;
  return { maxAllowed, minAllowed };
}

/**
 * تشخیص صف از وضعیت ۵ سطح دفتر سفارش با سقف/کف مجاز همان روز.
 * صف خرید: بهترین خرید در/بالای سقف مجاز و هیچ فروش قابل معامله (فروش ≤ سقف) نباشد.
 * صف فروش: بهترین فروش در/زیر کف مجاز و هیچ خرید قابل معامله (خرید ≥ کف) نباشد.
 */
export function detectHistoricalQueue(levels, maxAllowed, minAllowed) {
  const max = positive(maxAllowed);
  const min = positive(minAllowed);
  if (!(max > 0) || !(min > 0)) return { side: 'none', volume: 0 };
  let bestBid = null;
  let bestAsk = null;
  let executableSell = false;
  let executableBuy = false;
  const epsMax = Math.max(PRICE_EPS, Math.abs(max) * 1e-6);
  const epsMin = Math.max(PRICE_EPS, Math.abs(min) * 1e-6);

  for (const level of levels) {
    if (!level) continue;
    if (level.bidQty > 0 && level.bidPrice > 0) {
      if (!bestBid || level.bidPrice > bestBid.bidPrice) bestBid = level;
      if (level.bidPrice >= min - epsMin) executableBuy = true;
    }
    if (level.askQty > 0 && level.askPrice > 0) {
      if (!bestAsk || level.askPrice < bestAsk.askPrice) bestAsk = level;
      if (level.askPrice <= max + epsMax) executableSell = true;
    }
  }

  if (bestBid && bestBid.bidPrice >= max - epsMax && !executableSell) {
    return { side: 'buy', volume: bestBid.bidQty };
  }
  if (bestAsk && bestAsk.askPrice <= min + epsMin && !executableBuy) {
    return { side: 'sell', volume: bestAsk.askQty };
  }
  return { side: 'none', volume: 0 };
}

/**
 * بازسازی دفتر سفارش delta روزانه و استخراج سقف حجم صف هر سمت و تعداد اپیزودها.
 * ورودی: payload پاسخ BestLimits/{insCode}/{date} (bestLimitsHistory).
 */
export function computeQueueHistoryDay(payload, maxAllowed, minAllowed) {
  const rows = Array.isArray(payload?.bestLimitsHistory)
    ? payload.bestLimitsHistory
    : Array.isArray(payload)
      ? payload
      : [];
  const emptyResult = {
    buyPeak: 0,
    sellPeak: 0,
    buyEpisodes: 0,
    sellEpisodes: 0,
    snapshots: 0,
    events: rows.length,
    empty: rows.length === 0,
  };
  if (!rows.length) return emptyResult;

  const groups = [];
  const groupByRef = new Map();
  let fallbackRef = 0;
  for (const row of rows) {
    if (!row) continue;
    let ref = row.refID ?? row.refId ?? row.refid;
    if (ref === undefined || ref === null || ref === '') {
      ref = `__row_${fallbackRef}`;
      fallbackRef += 1;
    }
    let group = groupByRef.get(ref);
    if (!group) {
      group = {
        time: parseHhmmss(row.hEven),
        rows: [],
      };
      groupByRef.set(ref, group);
      groups.push(group);
    } else if (group.time === null) {
      group.time = parseHhmmss(row.hEven);
    }
    group.rows.push(row);
  }

  const levels = new Map();
  let currentSide = 'none';
  let currentPeak = 0;
  let buyPeak = 0;
  let sellPeak = 0;
  let buyEpisodes = 0;
  let sellEpisodes = 0;
  let snapshots = 0;

  const finalizeEpisode = () => {
    if (currentSide === 'buy' && currentPeak > 0) {
      buyEpisodes += 1;
      if (currentPeak > buyPeak) buyPeak = currentPeak;
    } else if (currentSide === 'sell' && currentPeak > 0) {
      sellEpisodes += 1;
      if (currentPeak > sellPeak) sellPeak = currentPeak;
    }
    currentPeak = 0;
  };

  for (const group of groups) {
    for (const row of group.rows) {
      const index = Number(row.number);
      if (!Number.isFinite(index) || index <= 0 || index > 10) continue;
      levels.set(index, {
        bidQty: positive(row.qTitMeDem),
        bidPrice: positive(row.pMeDem),
        askQty: positive(row.qTitMeOf),
        askPrice: positive(row.pMeOf),
      });
    }
    if (group.time === null) continue;
    if (group.time < QUEUE_WINDOW_START_SECONDS || group.time > QUEUE_WINDOW_END_SECONDS) continue;
    snapshots += 1;
    const queue = detectHistoricalQueue(levels.values(), maxAllowed, minAllowed);
    if (queue.side === 'none' || !(queue.volume > 0)) {
      finalizeEpisode();
      currentSide = 'none';
      continue;
    }
    if (queue.side === currentSide) {
      if (queue.volume > currentPeak) currentPeak = queue.volume;
    } else {
      finalizeEpisode();
      currentSide = queue.side;
      currentPeak = queue.volume;
    }
  }
  finalizeEpisode();

  return {
    buyPeak,
    sellPeak,
    buyEpisodes,
    sellEpisodes,
    snapshots,
    events: rows.length,
    empty: false,
  };
}

/**
 * خلاصهٔ آماری صف برای نمایش/شرط: میانگین فقط روی روزهای صف‌دار همان سمت در پنجرهٔ زمانی.
 */
export function summarizeQueueHistory(rows = [], side = 'buy', windowDays = 30) {
  const values = [];
  for (const row of rows) {
    const value =
      side === 'sell'
        ? Number(row?.sellPeak ?? row?.sell_peak ?? 0)
        : Number(row?.buyPeak ?? row?.buy_peak ?? 0);
    if (value > 0) values.push(value);
  }
  if (!values.length) {
    return {
      count: 0,
      avgVolume: 0,
      windowDays: Math.max(1, Math.floor(Number(windowDays) || 30)),
    };
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    count: values.length,
    avgVolume: total / values.length,
    windowDays: Math.max(1, Math.floor(Number(windowDays) || 30)),
  };
}
