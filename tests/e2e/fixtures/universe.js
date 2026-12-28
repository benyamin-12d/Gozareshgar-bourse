/**
 * جهان مصنوعی و ثابت آزمون‌ها: ۱۵ سهام عادی در ۳ صنعت + ۴ ردیف غیرمجاز + ۲ نماد متوقف.
 * اعداد از پاسخ واقعی TSETMC الگو گرفته و ساده/پاک‌سازی شده‌اند؛ هیچ دادهٔ زنده‌ای لازم نیست.
 */

export const SECTORS = {
  27: { code: '27', name: 'فلزات اساسی', sectorPE: 7.5 },
  33: { code: '33', name: 'خودروسازی', sectorPE: 0 },
  41: { code: '41', name: 'بانک‌ها و موسسات اعتباری', sectorPE: 10 },
};

/** @typedef {{symbol: string, name: string, insCode: string, insID: string, sectorCode: string, pe: number, eps: number, priceYesterday: number, priceLast: number, priceClose: number, volume: number, queue?: 'buy'|'sell'}} StockDef */

/** @type {StockDef[]} */
export const ACTIVE_STOCKS = [
  {
    symbol: 'فولاد',
    name: 'فولاد مبارکه اصفهان',
    insCode: '46348559193224090',
    insID: 'IRO1FOLD0001',
    sectorCode: '27',
    pe: 8,
    eps: 738,
    priceYesterday: 5740,
    priceLast: 5900,
    priceClose: 5860,
    volume: 50_000_000,
  },
  {
    symbol: 'فملی',
    name: 'ملی صنایع مس ایران',
    insCode: '22811121514677053',
    insID: 'IRO1FMEL0001',
    sectorCode: '27',
    pe: 9,
    eps: 1302,
    priceYesterday: 11500,
    priceLast: 11800,
    priceClose: 11720,
    volume: 20_000_000,
  },
  {
    symbol: 'کگل',
    name: 'گل گهر',
    insCode: '35700344710445044',
    insID: 'IRO1KEGL0001',
    sectorCode: '27',
    pe: 7,
    eps: 645,
    priceYesterday: 4500,
    priceLast: 4550,
    priceClose: 4520,
    volume: 12_000_000,
  },
  {
    symbol: 'فخوز',
    name: 'فولاد خوزستان',
    insCode: '17275530547684012',
    insID: 'IRO1FKHZ0001',
    sectorCode: '27',
    pe: 6,
    eps: 1330,
    priceYesterday: 8000,
    priceLast: 7950,
    priceClose: 7980,
    volume: 8_000_000,
  },
  {
    symbol: 'ذوب',
    name: 'ذوب آهن اصفهان',
    insCode: '39370039477346027',
    insID: 'IRO1ZOBI0001',
    sectorCode: '27',
    pe: 0,
    eps: 0,
    priceYesterday: 2500,
    priceLast: 2560,
    priceClose: 2540,
    volume: 30_000_000,
  },
  {
    symbol: 'خودرو',
    name: 'ایران خودرو',
    insCode: '65883838195688438',
    insID: 'IRO1KHOD0001',
    sectorCode: '33',
    pe: 12,
    eps: 256,
    priceYesterday: 3000,
    priceLast: 3100,
    priceClose: 3080,
    volume: 80_000_000,
  },
  {
    symbol: 'خساپا',
    name: 'سایپا',
    insCode: '44891482026867833',
    insID: 'IRO1KHSB0001',
    sectorCode: '33',
    pe: 15,
    eps: 144,
    priceYesterday: 2200,
    priceLast: 2090,
    priceClose: 2120,
    volume: 90_000_000,
    queue: 'sell',
  },
  {
    symbol: 'خپارس',
    name: 'پارس خودرو',
    insCode: '32582690102455680',
    insID: 'IRO1KPAR0001',
    sectorCode: '33',
    pe: 0,
    eps: 0,
    priceYesterday: 1800,
    priceLast: 1830,
    priceClose: 1815,
    volume: 25_000_000,
  },
  {
    symbol: 'خزامیا',
    name: 'زامیاد',
    insCode: '28342122698972925',
    insID: 'IRO1KZMY0001',
    sectorCode: '33',
    pe: 10,
    eps: 416,
    priceYesterday: 4100,
    priceLast: 4200,
    priceClose: 4160,
    volume: 10_000_000,
  },
  {
    symbol: 'وتوس',
    name: 'توسعه شهریار',
    insCode: '48729213426384268',
    insID: 'IRO1VTOS0001',
    sectorCode: '33',
    pe: 14,
    eps: 85,
    priceYesterday: 1200,
    priceLast: 1190,
    priceClose: 1195,
    volume: 15_000_000,
  },
  {
    symbol: 'وبملت',
    name: 'بانک ملت',
    insCode: '77825336435751367',
    insID: 'IRO1BMLT0001',
    sectorCode: '41',
    pe: 6,
    eps: 173,
    priceYesterday: 1000,
    priceLast: 1050,
    priceClose: 1040,
    volume: 120_000_000,
    queue: 'buy',
  },
  {
    symbol: 'وبصادر',
    name: 'بانک صادرات',
    insCode: '63917450551501419',
    insID: 'IRO1BSDR0001',
    sectorCode: '41',
    pe: 9,
    eps: 90,
    priceYesterday: 800,
    priceLast: 820,
    priceClose: 815,
    volume: 100_000_000,
  },
  {
    symbol: 'وتجارت',
    name: 'بانک تجارت',
    insCode: '13386058936015714',
    insID: 'IRO1TJRT0001',
    sectorCode: '41',
    pe: 0,
    eps: 0,
    priceYesterday: 600,
    priceLast: 590,
    priceClose: 595,
    volume: 70_000_000,
  },
  {
    symbol: 'وبپارسان',
    name: 'پارس سامان',
    insCode: '28335398456343923',
    insID: 'IRO1BPAR0001',
    sectorCode: '41',
    pe: 11,
    eps: 120,
    priceYesterday: 1300,
    priceLast: 1340,
    priceClose: 1325,
    volume: 20_000_000,
  },
  {
    symbol: 'وپاسار',
    name: 'پاسارگاد',
    insCode: '34129406514029356',
    insID: 'IRO1PASR0001',
    sectorCode: '41',
    pe: 7,
    eps: 313,
    priceYesterday: 2200,
    priceLast: 2180,
    priceClose: 2190,
    volume: 18_000_000,
  },
];

/** نمادهای متوقف (در GetInstrumentStateTop هستند و در اسنپ‌شات فعال نیستند). */
export const HALTED_STOCKS = [
  {
    symbol: 'کاوان',
    name: 'کاوان',
    insCode: '55555555555555551',
    insID: 'IRO1KVAN0001',
    sectorCode: '27',
    eps: 500,
    priceClose: 5625,
    priceLast: 5625,
    priceYesterday: 5550,
    volume: 1200,
    haltedSince: 20261220,
  },
  {
    symbol: 'وفیروزه',
    name: 'فیروزه',
    insCode: '55555555555555552',
    insID: 'IRO1VFRZ0001',
    sectorCode: '33',
    eps: 300,
    priceClose: 6240,
    priceLast: 6240,
    priceYesterday: 6200,
    volume: 800,
    haltedSince: 20261219,
  },
];

export const EXCLUDED_ROWS = [
  {
    insCode: '90000000000000001',
    lVal18AFC: 'صآگاس',
    lVal30: 'صندوق آگاس',
    yVal: 500,
    flow: 4,
    cGrValCot: 'N1',
    pdv: 15000,
    pcl: 14900,
    py: 14800,
    qtj: 1000000,
    qtc: 15000000000,
    ztt: 120,
    pe: 0,
  },
  {
    insCode: '90000000000000002',
    lVal18AFC: 'خودروح',
    lVal30: 'حق تقدم خودرو',
    yVal: 316,
    flow: 1,
    cGrValCot: 'N1',
    pdv: 350,
    pcl: 340,
    py: 330,
    qtj: 5000000,
    qtc: 1750000000,
    ztt: 400,
    pe: 0,
  },
  {
    insCode: '90000000000000003',
    lVal18AFC: 'کیمیا',
    lVal30: 'کیمیا',
    yVal: 300,
    flow: 1,
    cGrValCot: 'F3',
    pdv: 5000,
    pcl: 4980,
    py: 4950,
    qtj: 100000,
    qtc: 500000000,
    ztt: 50,
    pe: 5,
  },
  {
    insCode: '90000000000000004',
    lVal18AFC: 'زعفران',
    lVal30: 'زعفران',
    yVal: 700,
    flow: 4,
    cGrValCot: 'N1',
    pdv: 90000,
    pcl: 89500,
    py: 89000,
    qtj: 100,
    qtc: 9000000,
    ztt: 10,
    pe: 0,
  },
];

export function roundPrice(value) {
  return Math.max(1, Math.round(Number(value) || 0));
}

export function stockLimits(stock) {
  const maxAllowed = Math.ceil(stock.priceYesterday * 1.05);
  const minAllowed = Math.floor(stock.priceYesterday * 0.95);
  return { maxAllowed, minAllowed };
}

export function bestLimitsFor(stock) {
  const { maxAllowed, minAllowed } = stockLimits(stock);
  if (stock.queue === 'buy') {
    return [
      { n: 1, qTitMeDem: 2_500_000, pMeDem: maxAllowed, qTitMeOf: 0, pMeOf: 0 },
      { n: 2, qTitMeDem: 800_000, pMeDem: maxAllowed, qTitMeOf: 0, pMeOf: 0 },
      { n: 3, qTitMeDem: 500_000, pMeDem: maxAllowed, qTitMeOf: 0, pMeOf: 0 },
      { n: 4, qTitMeDem: 300_000, pMeDem: maxAllowed - 1, qTitMeOf: 0, pMeOf: 0 },
      { n: 5, qTitMeDem: 200_000, pMeDem: maxAllowed - 2, qTitMeOf: 0, pMeOf: 0 },
    ];
  }
  if (stock.queue === 'sell') {
    return [
      { n: 1, qTitMeDem: 0, pMeDem: 0, qTitMeOf: 1_800_000, pMeOf: minAllowed },
      { n: 2, qTitMeDem: 0, pMeDem: 0, qTitMeOf: 700_000, pMeOf: minAllowed },
      { n: 3, qTitMeDem: 0, pMeDem: 0, qTitMeOf: 400_000, pMeOf: minAllowed + 1 },
      { n: 4, qTitMeDem: 0, pMeDem: 0, qTitMeOf: 200_000, pMeOf: minAllowed + 2 },
      { n: 5, qTitMeDem: 0, pMeDem: 0, qTitMeOf: 100_000, pMeOf: minAllowed + 3 },
    ];
  }
  return [
    { n: 1, qTitMeDem: 50_000, pMeDem: stock.priceLast - 2, qTitMeOf: 40_000, pMeOf: stock.priceLast + 2 },
    { n: 2, qTitMeDem: 30_000, pMeDem: stock.priceLast - 3, qTitMeOf: 20_000, pMeOf: stock.priceLast + 3 },
    { n: 3, qTitMeDem: 10_000, pMeDem: stock.priceLast - 4, qTitMeOf: 10_000, pMeOf: stock.priceLast + 4 },
    { n: 4, qTitMeDem: 5_000, pMeDem: stock.priceLast - 5, qTitMeOf: 5_000, pMeOf: stock.priceLast + 5 },
    { n: 5, qTitMeDem: 2_000, pMeDem: stock.priceLast - 6, qTitMeOf: 2_000, pMeOf: stock.priceLast + 6 },
  ];
}

export function marketWatchRow(stock) {
  const { maxAllowed, minAllowed } = stockLimits(stock);
  const value = stock.volume * stock.priceLast;
  return {
    insCode: stock.insCode,
    insID: stock.insID,
    lVal18AFC: stock.symbol,
    lVal30: stock.name,
    pdv: stock.priceLast,
    pcl: stock.priceClose,
    py: stock.priceYesterday,
    pf: stock.priceLast,
    pmx: stock.priceLast,
    pmn: stock.priceLast,
    pMax: maxAllowed,
    pMin: minAllowed,
    qtj: stock.volume,
    qtc: value,
    ztt: Math.max(1, Math.round(stock.volume / 2000)),
    pe: stock.pe,
    eps: stock.eps,
    ztd: 100_000_000_000,
    csv: stock.sectorCode,
    yVal: 300,
    flow: 1,
    cGrValCot: 'N1',
    blDs: bestLimitsFor(stock),
  };
}

export function marketWatchPayload() {
  return {
    marketwatch: [...ACTIVE_STOCKS.map(marketWatchRow), ...EXCLUDED_ROWS],
  };
}

export function instrumentInfoPayload(stock) {
  const sector = SECTORS[stock.sectorCode] || { code: stock.sectorCode, name: '', sectorPE: 0 };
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
        psr: 1.2,
      },
      staticThreshold: {
        psGelStaMax: maxAllowed,
        psGelStaMin: minAllowed,
      },
      qTotTran5JAvg: Math.round(stock.volume * 0.8),
      zTitad: 100_000_000_000,
      yVal: 300,
      flow: 1,
      cgrValCot: 'N1',
    },
  };
}

/** @param {string} insCode */
export function findStock(insCode) {
  return (
    ACTIVE_STOCKS.find((stock) => stock.insCode === String(insCode)) ||
    HALTED_STOCKS.find((stock) => stock.insCode === String(insCode)) ||
    null
  );
}
