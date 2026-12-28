import { DEFAULT_FLOW_DOMINANCE_PCT } from '../conditions/registry.js';
import { isValidNumber } from '../utils/format.js';

export function getBasisPrice(stock, priceBasis = 'last') {
  const last = stock.priceLast > 0 ? stock.priceLast : 0;
  const close = stock.priceClose > 0 ? stock.priceClose : 0;
  const yesterday = stock.priceYesterday > 0 ? stock.priceYesterday : 0;
  if (priceBasis === 'close') return close || last || yesterday || 0;
  return last || close || yesterday || 0;
}

export function computeChangePct(basisPrice, priceYesterday) {
  if (!(basisPrice > 0) || !(priceYesterday > 0)) return null;
  return (basisPrice / priceYesterday - 1) * 100;
}

export function computePeGap(pe, sectorPe) {
  if (!(pe > 0) || !(sectorPe > 0)) return null;
  return (pe / sectorPe - 1) * 100;
}

export function median(values) {
  const numbers = values.filter((value) => isValidNumber(value)).sort((a, b) => a - b);
  if (numbers.length === 0) return null;
  const middle = Math.floor(numbers.length / 2);
  if (numbers.length % 2 === 1) return numbers[middle];
  return (numbers[middle - 1] + numbers[middle]) / 2;
}

export function buildSectorPeFallback(stocks) {
  const grouped = new Map();
  for (const stock of stocks) {
    const code = String(stock.sectorCode ?? '');
    if (!code || !(stock.pe > 0)) continue;
    if (!grouped.has(code)) grouped.set(code, []);
    grouped.get(code).push(stock.pe);
  }
  const result = new Map();
  for (const [code, values] of grouped) {
    const value = median(values);
    if (value !== null) result.set(code, { pe: value, sampleSize: values.length });
  }
  return result;
}

export function buildSectorLabels(stocks, instrumentInfoCache = new Map(), sectorCache = new Map()) {
  const labels = new Map();
  for (const stock of stocks) {
    if (stock.sectorCode && !labels.has(stock.sectorCode)) labels.set(stock.sectorCode, '');
  }
  for (const [code, entry] of sectorCache) {
    if (entry?.sector_name) labels.set(String(code), entry.sector_name);
  }
  for (const info of instrumentInfoCache.values()) {
    if (info?.sectorCode && info?.sectorName) labels.set(String(info.sectorCode), info.sectorName);
  }
  return labels;
}

/**
 * تشخیص صف با منطق TSETMC:
 * صف خرید: قیمت در سقف مجاز و هیچ سفارش فروش قابل معامله (قیمت ≤ سقف) وجود ندارد.
 * صف فروش: قیمت در کف مجاز و هیچ سفارش خرید قابل معامله (قیمت ≥ کف) وجود ندارد.
 */
export function detectQueue(stock, info = null) {
  // مقدار تازهٔ اسنپ‌شات/رکورد جلسه بر کش روزانهٔ اطلاعات سهم اولویت دارد تا تغییر دامنهٔ قیمت نادیده گرفته نشود.
  const maxAllowed = stock.maxAllowed > 0 ? stock.maxAllowed : info?.maxAllowed > 0 ? info.maxAllowed : null;
  const minAllowed = stock.minAllowed > 0 ? stock.minAllowed : info?.minAllowed > 0 ? info.minAllowed : null;
  const price = stock.priceLast > 0 ? stock.priceLast : stock.priceClose;
  const levels = Array.isArray(stock.bestLimits) ? stock.bestLimits : [];
  const base = {
    side: 'none',
    active: false,
    volume: 0,
    avgPrice: null,
    hasData: levels.length > 0,
    maxAllowed,
    minAllowed,
    price,
    levelsCount: levels.length,
  };
  if (!levels.length || !(price > 0) || !(maxAllowed > 0) || !(minAllowed > 0)) {
    return base;
  }

  const epsMax = Math.max(0.011, Math.abs(maxAllowed) * 1e-6);
  const epsMin = Math.max(0.011, Math.abs(minAllowed) * 1e-6);
  const atMax = Math.abs(price - maxAllowed) <= epsMax;
  const atMin = Math.abs(price - minAllowed) <= epsMin;

  const bids = levels.filter((level) => level.bidQty > 0 && level.bidPrice > 0);
  const asks = levels.filter((level) => level.askQty > 0 && level.askPrice > 0);

  if (atMax) {
    const sellOrdersAtOrBelowCeiling = asks.filter((level) => level.askPrice <= maxAllowed + epsMax);
    if (sellOrdersAtOrBelowCeiling.length === 0) {
      const queueOrders = bids.filter((level) => level.bidPrice >= maxAllowed - epsMax);
      const volume = queueOrders.reduce((sum, level) => sum + level.bidQty, 0);
      if (volume > 0) {
        const weighted = queueOrders.reduce((sum, level) => sum + level.bidQty * level.bidPrice, 0);
        return {
          ...base,
          side: 'buy',
          active: true,
          volume,
          avgPrice: weighted / volume,
        };
      }
    }
  }

  if (atMin) {
    const buyOrdersAtOrAboveFloor = bids.filter((level) => level.bidPrice >= minAllowed - epsMin);
    if (buyOrdersAtOrAboveFloor.length === 0) {
      const queueOrders = asks.filter((level) => level.askPrice <= minAllowed + epsMin);
      const volume = queueOrders.reduce((sum, level) => sum + level.askQty, 0);
      if (volume > 0) {
        const weighted = queueOrders.reduce((sum, level) => sum + level.askQty * level.askPrice, 0);
        return {
          ...base,
          side: 'sell',
          active: true,
          volume,
          avgPrice: weighted / volume,
        };
      }
    }
  }

  return base;
}

export function computeVolumeSurge(volume, avgVolume) {
  if (!(avgVolume > 0) || !isValidNumber(volume)) return null;
  return (volume / avgVolume - 1) * 100;
}

export function computeNdayChange(priceHistory, days) {
  if (!Array.isArray(priceHistory) || !(days >= 1)) return null;
  if (priceHistory.length < days + 1) return null;
  const sorted = priceHistory;
  const latest = sorted[0];
  const past = sorted[days];
  const latestPrice = latest.close > 0 ? latest.close : latest.last;
  const pastPrice = past.close > 0 ? past.close : past.last;
  if (!(latestPrice > 0) || !(pastPrice > 0)) return null;
  return (latestPrice / pastPrice - 1) * 100;
}

/**
 * جمع سرانهٔ خریداران و فروشندگان حقیقی در N روز اخیر.
 * سرانهٔ هر روز = ارزش معاملات حقیقی همان سمت ÷ تعداد کدهای حقیقی همان سمت.
 * برتری هر سمت وقتی است که نسبت به طرف مقابل حداقل به اندازهٔ آستانهٔ درصدی بیشتر باشد:
 * (بزرگ‌تر ÷ کوچک‌تر − ۱) × ۱۰۰ ≥ آستانه.
 */
export function summarizeFlow(records, days, dominancePct = DEFAULT_FLOW_DOMINANCE_PCT) {
  if (!Array.isArray(records) || records.length === 0) return null;
  const limit = Math.max(1, Math.floor(Number(days) || 15));
  const usable = records
    .filter((record) => {
      const buyCount = Number(record.buyIndividualCount) || 0;
      const sellCount = Number(record.sellIndividualCount) || 0;
      return buyCount > 0 || sellCount > 0;
    })
    .slice(0, limit);
  if (usable.length === 0) return null;

  let buyerSum = 0;
  let sellerSum = 0;
  let estimated = false;
  let buyerDays = 0;
  let sellerDays = 0;
  for (const record of usable) {
    const buyCount = Number(record.buyIndividualCount) || 0;
    const sellCount = Number(record.sellIndividualCount) || 0;
    if (buyCount > 0) {
      buyerSum += (Number(record.buyIndividualValue) || 0) / buyCount;
      buyerDays += 1;
    }
    if (sellCount > 0) {
      sellerSum += (Number(record.sellIndividualValue) || 0) / sellCount;
      sellerDays += 1;
    }
    if (record.estimated) estimated = true;
  }

  const parsedThreshold = Number(dominancePct);
  const threshold =
    Number.isFinite(parsedThreshold) && parsedThreshold >= 0 ? parsedThreshold : DEFAULT_FLOW_DOMINANCE_PCT;
  const smaller = Math.min(buyerSum, sellerSum);
  const larger = Math.max(buyerSum, sellerSum);
  let dominancePctValue = 0;
  if (larger > 0) {
    dominancePctValue = smaller > 0 ? (larger / smaller - 1) * 100 : Infinity;
  }
  let verdict = 'equal';
  if (buyerSum !== sellerSum && dominancePctValue >= threshold) {
    verdict = buyerSum > sellerSum ? 'buyer' : 'seller';
  }
  return {
    days: limit,
    validDays: usable.length,
    buyerSum,
    sellerSum,
    buyerDays,
    sellerDays,
    differencePct: dominancePctValue,
    dominancePct: dominancePctValue,
    threshold,
    verdict,
    estimated,
    latestDate: usable[0]?.date ?? null,
    records: usable,
  };
}

export function resolveSectorPe({ info, sectorEntry, sectorFallback }) {
  if (info?.sectorPE > 0) {
    return { sectorPe: info.sectorPE, estimated: false, source: 'direct' };
  }
  if (sectorEntry?.sector_pe > 0) {
    return {
      sectorPe: sectorEntry.sector_pe,
      estimated: sectorEntry.source !== 'direct',
      source: sectorEntry.source || 'direct',
    };
  }
  if (sectorFallback?.pe > 0) {
    return { sectorPe: sectorFallback.pe, estimated: true, source: 'median' };
  }
  return { sectorPe: null, estimated: false, source: 'none' };
}

export function enrichStock(stock, options = {}) {
  const {
    info = null,
    sectorEntry = null,
    sectorFallback = null,
    volumeStat = null,
    priceHistory = null,
    sessionCloses = null,
    settings = {},
    queueStats = null,
    queueCoverage = null,
  } = options;

  const sectorCode = info?.sectorCode || stock.sectorCode || '';
  const sectorName = info?.sectorName || sectorEntry?.sector_name || stock.sectorName || '';
  const sectorResolved = resolveSectorPe({ info, sectorEntry, sectorFallback });
  const basisPrice = getBasisPrice(stock, settings.price_basis);
  const changePct = computeChangePct(basisPrice, stock.priceYesterday);
  const queue = detectQueue(stock, info);
  const volumeAvg = volumeStat?.avgVolume > 0 ? volumeStat.avgVolume : null;
  const volumeAvgDays = volumeStat?.days ?? null;
  const volumeSurgePct = computeVolumeSurge(stock.volume, volumeAvg);
  const changeNDays = computeNdayChange(priceHistory, settings.change_days);
  const flow = summarizeFlow(options.flowRecords, settings.real_flow_days, settings.real_flow_dominance_pct);

  return {
    ...stock,
    sectorCode,
    sectorName,
    sectorPE: sectorResolved.sectorPe,
    sectorPeEstimated: sectorResolved.estimated,
    sectorPeSource: sectorResolved.source,
    peGap: computePeGap(stock.pe, sectorResolved.sectorPe),
    basisPrice,
    changePct,
    queue,
    volumeAvg,
    volumeAvgDays,
    volumeSurgePct,
    changeNDays,
    changeDays: settings.change_days,
    sessionCloses: Array.isArray(sessionCloses) ? sessionCloses : null,
    queueStats: queueStats && queueStats.count > 0 ? queueStats : null,
    queueCoverage:
      queueCoverage && Number(queueCoverage.total) > 0
        ? {
            total: Number(queueCoverage.total),
            cached: Math.max(0, Number(queueCoverage.cached) || 0),
            missing: Math.max(0, Number(queueCoverage.missing) || 0),
          }
        : null,
    flow,
  };
}
