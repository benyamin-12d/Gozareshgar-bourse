import { ACTIVE_STOCKS, HALTED_STOCKS, SECTORS, stockLimits } from './universe.js';
import { REFERENCE_DATE, TRADING_DATES, tradingDateIndex } from './tradingDates.js';

/**
 * ردیف‌های فایل رسمی روزانه (GetInstrmentsHistoryInDay) برای یک تاریخ.
 * برای تاریخ مرجع ۲۰۲۶۱۲۲۳ از اعداد اسنپ‌شات و برای تاریخ‌های گذشته از سری قطعی استفاده می‌شود.
 */
export function dailyRowForStock(stock, date, { missingVolume = false } = {}) {
  const index = tradingDateIndex(date);
  const dayIndex = index >= 0 ? index : 1;
  const olderCloseFor = (offset) => {
    if (dayIndex + offset === 0) return stock.priceClose;
    return Math.max(1, Math.round(stock.priceYesterday / (1 + (dayIndex + offset) * 0.0005)));
  };
  let close;
  let last;
  let volume;
  if (dayIndex === 0) {
    close = stock.priceClose;
    last = stock.priceLast;
    volume = stock.volume;
  } else {
    close = Math.max(1, Math.round(stock.priceYesterday * (1 - (dayIndex - 1) * 0.0004)));
    last = close;
    volume = Math.round(stock.volume * (0.55 + ((stock.insID.length + dayIndex * 7) % 5) * 0.08));
  }
  if (missingVolume) volume = 0;
  const value = volume * last;
  const priceMin = Math.floor(close * 0.95);
  const priceMax = Math.ceil(close * 1.05);
  return {
    insCode: stock.insCode,
    instrumentID: stock.insID,
    lVal18AFC: stock.symbol,
    lVal30: stock.name,
    pClosing: close,
    pDrCotVal: last,
    priceYesterday: olderCloseFor(1),
    priceFirst: last,
    priceMin,
    priceMax,
    qTotTran5J: volume,
    qTotCap: value,
    zTotTran: volume > 0 ? Math.max(1, Math.round(volume / 2000)) : 0,
    dEven: Number(date),
  };
}

export function buildDailyHistoryPayload(date, { complete = true, missingVolume = false } = {}) {
  const source = complete ? ACTIVE_STOCKS : ACTIVE_STOCKS.slice(0, 3);
  return {
    closingPriceDailyHistoryWithInstDetails: source.map((stock) =>
      dailyRowForStock(stock, date, { missingVolume }),
    ),
  };
}

export function buildClosingPriceInfo(stock, date) {
  const row = dailyRowForStock(stock, date);
  return {
    closingPriceInfo: {
      insCode: stock.insCode,
      instrumentID: stock.insID,
      dEven: Number(date),
      pClosing: row.pClosing,
      pDrCotVal: row.pDrCotVal,
      priceYesterday: row.priceYesterday,
      priceFirst: row.priceFirst,
      priceMin: row.priceMin,
      priceMax: row.priceMax,
      qTotTran5J: row.qTotTran5J,
      qTotCap: row.qTotCap,
      zTotTran: row.zTotTran,
      instrumentState: 'A',
    },
  };
}

export function buildInvalidClosingPriceInfo(stock, date) {
  return {
    closingPriceInfo: {
      insCode: stock.insCode,
      dEven: Number(date) - 1,
      pClosing: 0,
      pDrCotVal: 0,
      priceYesterday: 0,
      qTotTran5J: 0,
      qTotCap: 0,
      zTotTran: 0,
    },
  };
}

export function buildHaltedPriceHistory(stock) {
  const rows = [];
  const haltIndex = Math.max(1, tradingDateIndex(stock.haltedSince));
  for (let index = 0; index < 40; index += 1) {
    const date = TRADING_DATES[index];
    const priceMin = Math.floor(stock.priceClose * 0.95);
    const priceMax = Math.ceil(stock.priceClose * 1.05);
    if (index < haltIndex) {
      // ردیف‌های بعد از توقف (ریست سرور): بدون معامله.
      rows.push({
        dEven: date,
        pClosing: stock.priceClose,
        pDrCotVal: stock.priceLast,
        priceYesterday: stock.priceYesterday,
        priceFirst: stock.priceLast,
        priceMin,
        priceMax,
        qTotTran5J: 0,
        qTotCap: 0,
        zTotTran: 0,
      });
      continue;
    }
    const stepsBeforeHalt = index - haltIndex;
    const close =
      stepsBeforeHalt === 0
        ? stock.priceClose
        : Math.max(1, Math.round(stock.priceClose * (1 - stepsBeforeHalt * 0.004)));
    const last = stepsBeforeHalt === 0 ? stock.priceLast : close;
    const volume =
      stepsBeforeHalt === 0
        ? stock.volume
        : Math.round(stock.volume * (0.7 + ((index + stock.insID.length) % 4) * 0.1));
    rows.push({
      dEven: date,
      pClosing: close,
      pDrCotVal: last,
      priceYesterday: stepsBeforeHalt === 0 ? stock.priceYesterday : Math.max(1, Math.round(close * 1.003)),
      priceFirst: last,
      priceMin: Math.floor(close * 0.95),
      priceMax: Math.ceil(close * 1.05),
      qTotTran5J: volume,
      qTotCap: volume * close,
      zTotTran: Math.max(1, Math.round(volume / 1000)),
    });
  }
  return { closingPriceDaily: rows };
}

export function buildInstrumentStateTopPayload() {
  const rows = HALTED_STOCKS.map((stock, index) => ({
    insCode: stock.insCode,
    dEven: stock.haltedSince,
    idn: index + 1,
    cEtaval: 'IS',
    cEtavalTitle: 'ممنوع-متوقف',
    lVal18AFC: stock.symbol,
    lVal30: stock.name,
  }));
  // یک ردیف غیرسهام (صندوق) که باید توسط فیلتر نامزدها کنار گذاشته شود.
  rows.push({
    insCode: '90000000000000009',
    dEven: 20261220,
    idn: 99,
    cEtaval: 'IS',
    cEtavalTitle: 'ممنوع-متوقف',
    lVal18AFC: 'صآگاس',
    lVal30: 'صندوق آگاس',
  });
  return { instrumentState: rows };
}

export function sectorInstrumentInfo(sectorCode) {
  const sector = SECTORS[sectorCode];
  const stock = ACTIVE_STOCKS.find((item) => item.sectorCode === sectorCode) || ACTIVE_STOCKS[0];
  const { maxAllowed, minAllowed } = stockLimits(stock);
  return {
    instrumentInfo: {
      insCode: stock.insCode,
      instrumentID: stock.insID,
      lVal18AFC: stock.symbol,
      lVal30: stock.name,
      sector: { cSecVal: sector.code, lSecVal: sector.name },
      eps: {
        estimatedEPS: stock.eps,
        epsValue: stock.eps,
        sectorPE: sector.sectorPE,
        psr: 1.1,
      },
      staticThreshold: { psGelStaMax: maxAllowed, psGelStaMin: minAllowed },
      qTotTran5JAvg: Math.round(stock.volume * 0.8),
      zTitad: 100_000_000_000,
      yVal: 300,
      flow: 1,
      cgrValCot: 'N1',
    },
  };
}

export { REFERENCE_DATE };
