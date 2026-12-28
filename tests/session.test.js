import { describe, expect, it } from 'vitest';
import {
  canRequestDailyHistory,
  classifyMarketStateTitle,
  resolveMarketStatus,
} from '../src/domain/marketTime.js';
import { enrichStock } from '../src/domain/metrics.js';
import {
  normalizeDailySessionRows,
  normalizePriceHistory,
  normalizeStockRow,
} from '../src/domain/normalize.js';
import {
  buildDailySessionStocks,
  collectSessionCloses,
  selectSessionDisplay,
} from '../src/domain/session.js';
import { defaultSettings } from '../src/conditions/registry.js';

const baseStock = {
  insCode: '1001',
  insID: 'IRO1AAA0001',
  symbol: 'آزمون',
  name: 'سهم آزمایشی',
  priceLast: 100,
  priceClose: 100,
  priceYesterday: 95,
  volume: 10,
  value: 1000,
  trades: 2,
  pe: 7,
  sectorCode: '27',
  yVal: 300,
  flow: 1,
  board: 'N1',
  maxAllowed: 110,
  minAllowed: 90,
  bestLimits: [],
};

describe('وضعیت بازار از سرور', () => {
  it('عنوان وضعیت سرور را می‌شناسد', () => {
    expect(classifyMarketStateTitle('بسته')).toMatchObject({ code: 'closed', isOpen: false });
    expect(classifyMarketStateTitle('باز')).toMatchObject({ code: 'open', isOpen: true });
    expect(classifyMarketStateTitle('پیش از بازگشایی')).toMatchObject({
      code: 'pre',
      isOpen: false,
      isPreOpen: true,
    });
    expect(classifyMarketStateTitle('وضعیت ناشناخته')).toBeNull();
    expect(classifyMarketStateTitle('')).toBeNull();
  });

  it('resolveMarketStatus اولویت را به اعلام سرور می‌دهد و در نبود آن ساعت محلی را برمی‌گرداند', () => {
    const serverStatus = resolveMarketStatus({
      overview: { marketStateTitle: 'باز', tradeDate: 20261222, updatedAt: '2026-12-22T08:00:00.000Z' },
      now: new Date('2026-12-24T07:00:00Z'),
    });
    expect(serverStatus).toMatchObject({ code: 'open', isOpen: true, source: 'server', tradeDate: 20261222 });

    const localStatus = resolveMarketStatus({ overview: null, now: new Date('2026-12-26T05:00:00Z') });
    expect(localStatus.source).toBe('local');
    expect(localStatus.code).toBe('pre');
  });
});

describe('زمان مجاز درخواست فایل روزانهٔ کل بازار', () => {
  // تهران در آذر UTC+3:30 است.
  it('تاریخ‌های گذشته را همیشه مجاز می‌داند', () => {
    expect(
      canRequestDailyHistory(20261227, { now: new Date('2026-12-28T06:36:00Z'), marketOpen: true }),
    ).toBe(true);
    expect(canRequestDailyHistory(20261215, { now: new Date('2026-12-28T06:36:00Z') })).toBe(true);
  });

  it('فایل امروز را در حین باز بودن بازار یا پیش از پنجرهٔ انتشار درخواست نمی‌کند', () => {
    // ۱۰:۰۶ تهران، بازار باز
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T06:36:00Z'), marketOpen: true }),
    ).toBe(false);
    // ۱۰:۰۶ تهران، حتی اگر وضعیت بازار هنوز نرسیده باشد
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T06:36:00Z'), marketOpen: false }),
    ).toBe(false);
    // ۱۵:۳۰ تهران، پس از بستن بازار اما پیش از انتشار فایل
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T12:00:00Z'), marketOpen: false }),
    ).toBe(false);
  });

  it('فایل امروز را بعد از جلسه و از ساعت ۱۶:۳۰ تهران مجاز می‌داند', () => {
    // ۱۶:۲۹:۵۹ تهران
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T12:59:59Z'), marketOpen: false }),
    ).toBe(false);
    // ۱۶:۳۰ تهران
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T13:00:00Z'), marketOpen: false }),
    ).toBe(true);
    // ۱۷:۰۰ تهران
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T13:30:00Z'), marketOpen: false }),
    ).toBe(true);
    // اگر جلسه هنوز باز اعلام شده باشد، حتی بعد از ۱۶:۳۰ درخواست نمی‌شود.
    expect(
      canRequestDailyHistory(20261228, { now: new Date('2026-12-28T13:30:00Z'), marketOpen: true }),
    ).toBe(false);
  });

  it('تاریخ آینده یا نامعتبر را رد می‌کند', () => {
    expect(canRequestDailyHistory(20261229, { now: new Date('2026-12-28T14:00:00Z') })).toBe(false);
    expect(canRequestDailyHistory(0, { now: new Date('2026-12-28T14:00:00Z') })).toBe(false);
    expect(canRequestDailyHistory(null, { now: new Date('2026-12-28T14:00:00Z') })).toBe(false);
  });
});

describe('تاریخچهٔ قیمت پایانی جلسات برای تغییر N روزه', () => {
  const dates = [20261228, 20261227, 20261226, 20261222, 20261221];
  const closesByDate = new Map([
    [20261227, 100],
    [20261226, 90],
    [20261222, 80],
    [20261221, 70],
  ]);

  it('قیمت پایانی جلسات قبل از جلسهٔ مرجع را نزولی برمی‌گرداند', () => {
    expect(collectSessionCloses({ dates, closesByDate, refDate: 20261228 })).toEqual([100, 90, 80, 70]);
  });

  it('روز بدون فایل (حفرهٔ تاریخ) را رد می‌کند و بقیهٔ تاریخچه را نگه می‌دارد', () => {
    const withHole = new Map([...closesByDate].filter(([date]) => date !== 20261226));
    expect(collectSessionCloses({ dates, closesByDate: withHole, refDate: 20261228 })).toEqual([100, 80, 70]);
  });

  it('قیمت صفر یا نامعتبر را نادیده می‌گیرد', () => {
    const withZero = new Map(closesByDate);
    withZero.set(20261222, 0);
    withZero.set(20261221, null);
    expect(collectSessionCloses({ dates, closesByDate: withZero, refDate: 20261228 })).toEqual([100, 90]);
  });

  it('اگر تاریخ مرجع در لیست نباشد از تاریخ اول شروع می‌کند', () => {
    expect(collectSessionCloses({ dates, closesByDate, refDate: 20261229 })).toEqual([100, 90, 80, 70]);
  });

  it('برای دادهٔ ناکافی یا نامعتبر خالی برمی‌گرداند', () => {
    expect(collectSessionCloses({ dates: [20261228], closesByDate, refDate: 20261228 })).toEqual([]);
    expect(collectSessionCloses({ dates, closesByDate: null, refDate: 20261228 })).toEqual([]);
    expect(collectSessionCloses({ dates, closesByDate: new Map(), refDate: 20261228 })).toEqual([]);
  });
});

describe('رکورد جلسهٔ روزانه', () => {
  it('ردیف‌های روزانه را نرمال می‌کند', () => {
    const rows = normalizeDailySessionRows({
      closingPriceDailyHistoryWithInstDetails: [
        {
          insCode: 1001,
          instrumentID: 'IRO1AAA0001',
          lVal18AFC: 'آزمون',
          lVal30: 'سهم آزمایشی',
          pDrCotVal: 110,
          pClosing: 108,
          priceYesterday: 100,
          priceFirst: 101,
          priceMax: 112,
          priceMin: 99,
          qTotTran5J: 5000,
          qTotCap: 550000,
          zTotTran: 12,
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      insID: 'IRO1AAA0001',
      priceLast: 110,
      priceClose: 108,
      priceYesterday: 100,
      volume: 5000,
      value: 550000,
      trades: 12,
    });
  });

  it('ردیف روزانه را با insID به متادیتای سهم عادی متصل می‌کند حتی اگر insCode گرد شده باشد', () => {
    const rows = normalizeDailySessionRows({
      closingPriceDailyHistoryWithInstDetails: [
        {
          insCode: 999999,
          instrumentID: 'IRO1AAA0001',
          pDrCotVal: 120,
          pClosing: 119,
          priceYesterday: 110,
          qTotTran5J: 300,
          qTotCap: 36000,
          zTotTran: 4,
        },
        {
          insCode: 2,
          instrumentID: 'IRO1FUND001',
          pDrCotVal: 500,
          pClosing: 500,
          qTotTran5J: 100,
          qTotCap: 50000,
        },
      ],
    });
    const stocks = buildDailySessionStocks(rows, [baseStock]);
    expect(stocks).toHaveLength(1);
    expect(stocks[0]).toMatchObject({
      insCode: '1001',
      insID: 'IRO1AAA0001',
      symbol: 'آزمون',
      priceLast: 120,
      priceClose: 119,
      priceYesterday: 110,
      volume: 300,
      value: 36000,
      pe: 7,
      queueUnavailable: true,
    });
    expect(stocks[0].bestLimits).toEqual([]);
  });
});

const DAILY_20261221 = [
  {
    instrumentID: 'IRO1NBAB0001',
    lVal18AFC: 'آبادا',
    lVal30: 'توليد نيروي برق آبادان',
    priceYesterday: 22050,
    priceFirst: 22710,
    priceMin: 22710,
    priceMax: 22710,
    pClosing: 22710,
    pDrCotVal: 21410,
    qTotTran5J: 762599,
    qTotCap: 17318623290,
    zTotTran: 619,
  },
  {
    instrumentID: 'IRO1ZARM0001',
    lVal18AFC: 'غزر',
    lVal30: 'صنعتي زر ماكارون',
    priceYesterday: 9210,
    priceFirst: 9480,
    priceMin: 9350,
    priceMax: 9480,
    pClosing: 9480,
    pDrCotVal: 8810,
    qTotTran5J: 79721792,
    qTotCap: 755625265500,
    zTotTran: 1786,
  },
  {
    instrumentID: 'IRO1SSCO0001',
    lVal18AFC: 'سيسكو',
    lVal30: 'فولاد سيرجان ايرانيان',
    priceYesterday: 8080,
    priceFirst: 8160,
    priceMin: 8090,
    priceMax: 8320,
    pClosing: 8300,
    pDrCotVal: 7700,
    qTotTran5J: 111855121,
    qTotCap: 927994929580,
    zTotTran: 1857,
  },
  {
    instrumentID: 'IRO3TOTZ0001',
    lVal18AFC: 'فن افزار',
    lVal30: 'توسعه فن افزار توسن',
    priceYesterday: 13040,
    priceFirst: 13200,
    priceMin: 13030,
    priceMax: 13430,
    pClosing: 13370,
    pDrCotVal: 12890,
    qTotTran5J: 45161865,
    qTotCap: 603744710890,
    zTotTran: 1741,
  },
  {
    instrumentID: 'IRO3SAIZ0001',
    lVal18AFC: 'وسپهر',
    lVal30: 'گروه سرمايه گذاري سپهر صادرات',
    priceYesterday: 8910,
    priceFirst: 8650,
    priceMin: 8650,
    priceMax: 8800,
    pClosing: 8660,
    pDrCotVal: 9050,
    qTotTran5J: 49269035,
    qTotCap: 426498786090,
    zTotTran: 1627,
  },
  {
    instrumentID: 'IRO1RSOL0001',
    lVal18AFC: 'سليمان',
    lVal30: 'توليدي و صنعتي رسول اصفهان',
    priceYesterday: 17554,
    priceFirst: 18080,
    priceMin: 18080,
    priceMax: 18080,
    pClosing: 18080,
    pDrCotVal: 1000,
    qTotTran5J: 638899,
    qTotCap: 11551293920,
    zTotTran: 6521,
  },
  {
    instrumentID: 'IRO3NIAN0001',
    lVal18AFC: 'بانيان',
    lVal30: 'نيان باتري خاوران',
    priceYesterday: 26770,
    priceFirst: 27570,
    priceMin: 27400,
    priceMax: 27570,
    pClosing: 27570,
    pDrCotVal: 26800,
    qTotTran5J: 7006275,
    qTotCap: 193158281040,
    zTotTran: 703,
  },
  {
    instrumentID: 'IRO3FOHZ0001',
    lVal18AFC: 'هرمز',
    lVal30: 'فولاد هرمزگان جنوب',
    priceYesterday: 6640,
    priceFirst: 6450,
    priceMin: 6450,
    priceMax: 6620,
    pClosing: 6510,
    pDrCotVal: 6380,
    qTotTran5J: 32907556,
    qTotCap: 214275551190,
    zTotTran: 1018,
  },
  {
    instrumentID: 'IRO3TNZF0001',
    lVal18AFC: 'نيروترانسفو',
    lVal30: 'کارخانجات توليدي نيروترانسفو',
    priceYesterday: 26060,
    priceFirst: 25280,
    priceMin: 25280,
    priceMax: 25940,
    pClosing: 25330,
    pDrCotVal: 26050,
    qTotTran5J: 23230002,
    qTotCap: 588499771540,
    zTotTran: 2375,
  },
  {
    instrumentID: 'IRO7PDSZ0001',
    lVal18AFC: 'بپرديس',
    lVal30: 'بيمه پرديس',
    priceYesterday: 6430,
    priceFirst: 6620,
    priceMin: 6620,
    priceMax: 6620,
    pClosing: 6450,
    pDrCotVal: 6620,
    qTotTran5J: 72269,
    qTotCap: 478420780,
    zTotTran: 3,
  },
  {
    instrumentID: 'IRO7MLFZ0001',
    lVal18AFC: 'حيات',
    lVal30: 'بيمه زندگي مفيد',
    priceYesterday: 17500,
    priceFirst: 18020,
    priceMin: 18020,
    priceMax: 18020,
    pClosing: 17560,
    pDrCotVal: 18020,
    qTotTran5J: 1454684,
    qTotCap: 26213405680,
    zTotTran: 85,
  },
  {
    instrumentID: 'IRO1FRVR0001',
    lVal18AFC: 'فرآور',
    lVal30: 'فرآوري مواد معدني ايران',
    priceYesterday: 15930,
    priceFirst: 15470,
    priceMin: 15470,
    priceMax: 16400,
    pClosing: 16160,
    pDrCotVal: 16400,
    qTotTran5J: 6097395,
    qTotCap: 98555482110,
    zTotTran: 624,
  },
  {
    instrumentID: 'IRO1FOLD0001',
    lVal18AFC: 'فولاد',
    lVal30: 'فولاد مباركه اصفهان',
    priceYesterday: 6010,
    priceFirst: 5830,
    priceMin: 5830,
    priceMax: 5970,
    pClosing: 5860,
    pDrCotVal: 5950,
    qTotTran5J: 2507279139,
    qTotCap: 14704938151940,
    zTotTran: 36930,
  },
  {
    instrumentID: 'IRO1SIPA0001',
    lVal18AFC: 'خساپا',
    lVal30: 'سايپا',
    priceYesterday: 922,
    priceFirst: 895,
    priceMin: 895,
    priceMax: 947,
    pClosing: 916,
    pDrCotVal: 939,
    qTotTran5J: 19023483235,
    qTotCap: 17423185279944,
    zTotTran: 39639,
  },
  {
    instrumentID: 'IRO1TAMN0001',
    lVal18AFC: 'شستا',
    lVal30: 'سرمايه گذاري تامين اجتماعي',
    priceYesterday: 4710,
    priceFirst: 4570,
    priceMin: 4570,
    priceMax: 4690,
    pClosing: 4590,
    pDrCotVal: 4640,
    qTotTran5J: 1371404217,
    qTotCap: 6290798937260,
    zTotTran: 16582,
  },
  {
    instrumentID: 'IRO1GOLG0001',
    lVal18AFC: 'كگل',
    lVal30: 'معدني و صنعتي گل گهر',
    priceYesterday: 6060,
    priceFirst: 5880,
    priceMin: 5880,
    priceMax: 5880,
    pClosing: 5880,
    pDrCotVal: 5880,
    qTotTran5J: 278759961,
    qTotCap: 1639108570680,
    zTotTran: 3952,
  },
  {
    instrumentID: 'IRO1BMLT0001',
    lVal18AFC: 'وبملت',
    lVal30: 'بانك ملت',
    priceYesterday: 1962,
    priceFirst: 1904,
    priceMin: 1904,
    priceMax: 1977,
    pClosing: 1924,
    pDrCotVal: 1965,
    qTotTran5J: 9489364948,
    qTotCap: 18261154825801,
    zTotTran: 43439,
  },
];

function metaFromDaily(row) {
  return {
    insCode: `code-${row.instrumentID}`,
    insID: row.instrumentID,
    symbol: row.lVal18AFC,
    name: row.lVal30,
    priceLast: 1,
    priceClose: 1,
    priceYesterday: 1,
    volume: 0,
    value: 0,
    trades: 0,
    pe: 7,
    eps: null,
    shares: null,
    sectorCode: '27',
    yVal: 300,
    flow: 1,
    board: 'N1',
    maxAllowed: null,
    minAllowed: null,
    bestLimits: [],
  };
}

function normalizedFixtureStocks() {
  const rows = normalizeDailySessionRows({ closingPriceDailyHistoryWithInstDetails: DAILY_20261221 });
  const base = DAILY_20261221.map(metaFromDaily);
  return buildDailySessionStocks(rows, base);
}

describe('اعتبارسنجی ردیف‌های روزانه روی نمادهای واقعی', () => {
  it('قیمت آخرین معاملهٔ کهنه/خارج از بازهٔ روز (مثل آبادا و ۴۳ نماد دیگر) را با قیمت پایانی معتبر جایگزین می‌کند', () => {
    const stocks = normalizedFixtureStocks();
    const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
    const expectedFallback = {
      آبادا: 22710,
      غزر: 9480,
      سيسكو: 8300,
      'فن افزار': 13370,
      وسپهر: 8660,
      سليمان: 18080,
      بانيان: 27570,
      هرمز: 6510,
      نيروترانسفو: 25330,
    };
    for (const [symbol, expectedLast] of Object.entries(expectedFallback)) {
      const stock = bySymbol.get(symbol);
      expect(stock, symbol).toBeTruthy();
      expect(stock.priceLast, symbol).toBe(expectedLast);
      expect(stock.priceLast).toBeGreaterThanOrEqual(stock.dayMin - 0.011);
      expect(stock.priceLast).toBeLessThanOrEqual(stock.dayMax + 0.011);
    }
  });

  it('قیمت آخرین معاملهٔ معتبر داخل بازه را با قیمت پایانی بازنویسی نمی‌کند', () => {
    const stocks = normalizedFixtureStocks();
    const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
    const expectedKeep = {
      فرآور: { last: 16400, close: 16160 },
      فولاد: { last: 5950, close: 5860 },
      خساپا: { last: 939, close: 916 },
      شستا: { last: 4640, close: 4590 },
      كگل: { last: 5880, close: 5880 },
      وبملت: { last: 1965, close: 1924 },
      بپرديس: { last: 6620, close: 6450 },
      حيات: { last: 18020, close: 17560 },
    };
    for (const [symbol, expected] of Object.entries(expectedKeep)) {
      const stock = bySymbol.get(symbol);
      expect(stock.priceLast, symbol).toBe(expected.last);
      expect(stock.priceClose, symbol).toBe(expected.close);
    }
  });

  it('قیمت پایانی خارج از بازهٔ روز را خراب نمی‌کند (حجم مبنا) و first را معتبر می‌کند', () => {
    const stocks = normalizedFixtureStocks();
    const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
    expect(bySymbol.get('بپرديس').priceClose).toBe(6450);
    expect(bySymbol.get('بپرديس').dayMin).toBe(6620);
    expect(bySymbol.get('بپرديس').dayMax).toBe(6620);
    expect(bySymbol.get('حيات').priceClose).toBe(17560);
    for (const stock of stocks) {
      expect(stock.priceFirst, stock.symbol).toBeGreaterThanOrEqual(stock.dayMin - 0.011);
      expect(stock.priceFirst, stock.symbol).toBeLessThanOrEqual(stock.dayMax + 0.011);
    }
  });

  it('حجم، ارزش و تعداد معاملات همهٔ این ۱۷ نماد دقیق و سازگار با بازهٔ قیمتی روز است', () => {
    const rows = normalizeDailySessionRows({ closingPriceDailyHistoryWithInstDetails: DAILY_20261221 });
    const byId = new Map(rows.map((row) => [row.insID, row]));
    for (const raw of DAILY_20261221) {
      const row = byId.get(raw.instrumentID);
      expect(row, raw.lVal18AFC).toBeTruthy();
      expect(row.volume, raw.lVal18AFC).toBe(raw.qTotTran5J);
      expect(row.value, raw.lVal18AFC).toBe(raw.qTotCap);
      expect(row.trades, raw.lVal18AFC).toBe(raw.zTotTran);
      const avg = row.value / row.volume;
      expect(avg, `${raw.lVal18AFC} avg`).toBeGreaterThanOrEqual(row.dayMin - 0.5);
      expect(avg, `${raw.lVal18AFC} avg`).toBeLessThanOrEqual(row.dayMax + 0.5);
    }
  });

  it('درصد تغییر آبادا در مبنای «آخرین قیمت» مثبت است و با درصد رسمی هم‌خوان می‌شود', () => {
    const stocks = normalizedFixtureStocks();
    const settings = { ...defaultSettings(), price_basis: 'last' };
    const bySymbol = new Map(stocks.map((stock) => [stock.symbol, stock]));
    const enriched = new Map(stocks.map((stock) => [stock.symbol, enrichStock(stock, { settings })]));
    const abad = enriched.get('آبادا');
    expect(abad.changePct).toBeCloseTo((22710 / 22050 - 1) * 100, 4);
    expect(abad.changePct).toBeGreaterThan(0);
    // فرآور و خساپا با آخرین معاملهٔ معتبر باید همان مبنای last را حفظ کنند.
    expect(enriched.get('فرآور').changePct).toBeCloseTo((16400 / 15930 - 1) * 100, 4);
    expect(enriched.get('خساپا').changePct).toBeCloseTo((939 / 922 - 1) * 100, 4);
    // مبنای قیمت پایانی: بپرديس با قیمت پایانی رسمی ۶۴۵۰ (خارج از بازه به‌خاطر حجم مبنا)
    const closeSettings = { ...defaultSettings(), price_basis: 'close' };
    const paydar = enrichStock(bySymbol.get('بپرديس'), { settings: closeSettings });
    expect(paydar.changePct).toBeCloseTo((6450 / 6430 - 1) * 100, 4);
  });

  it('حجم/ارزش/تعداد صفر و منفی و ناسازگار را تمیز می‌کند', () => {
    const rows = normalizeDailySessionRows({
      closingPriceDailyHistoryWithInstDetails: [
        // حجم صفر ولی ارزش و تعداد مثبت (باقی‌ماندهٔ دادهٔ قبلی) ⇒ همه صفر
        {
          insCode: 1,
          instrumentID: 'A1',
          pClosing: 100,
          pDrCotVal: 100,
          priceMin: 90,
          priceMax: 110,
          priceYesterday: 95,
          qTotTran5J: 0,
          qTotCap: 500000,
          zTotTran: 3,
        },
        // حجم مثبت ولی ارزش صفر ⇒ ارزش از قیمت پایانی تخمین زده می‌شود
        {
          insCode: 2,
          instrumentID: 'A2',
          pClosing: 200,
          pDrCotVal: 201,
          priceMin: 190,
          priceMax: 210,
          priceYesterday: 195,
          qTotTran5J: 1000,
          qTotCap: 0,
          zTotTran: 4,
        },
        // مقادیر منفی/نامعتبر ⇒ صفر
        {
          insCode: 3,
          instrumentID: 'A3',
          pClosing: 300,
          pDrCotVal: 300,
          priceMin: 290,
          priceMax: 310,
          priceYesterday: 295,
          qTotTran5J: -5,
          qTotCap: -100,
          zTotTran: -2,
        },
        // آخرین معامله و پایانی هر دو خارج از بازه، ولی میانگین وزنی داخل بازه ⇒ آخرین معامله از VWAP
        {
          insCode: 4,
          instrumentID: 'A4',
          pClosing: 80,
          pDrCotVal: 500,
          priceMin: 90,
          priceMax: 110,
          priceYesterday: 95,
          qTotTran5J: 1000,
          qTotCap: 100000,
          zTotTran: 10,
        },
        // بدون بازهٔ معتبر: قیمت معتبر حفظ می‌شود
        {
          insCode: 5,
          instrumentID: 'A5',
          pClosing: 118,
          pDrCotVal: 120,
          priceMin: 0,
          priceMax: 0,
          priceYesterday: 115,
          qTotTran5J: 10,
          qTotCap: 1180,
          zTotTran: 1,
        },
        // first خارج از بازه ⇒ قیمت پایانی
        {
          insCode: 6,
          instrumentID: 'A6',
          pClosing: 150,
          pDrCotVal: 151,
          priceMin: 140,
          priceMax: 160,
          priceFirst: 999,
          priceYesterday: 145,
          qTotTran5J: 20,
          qTotCap: 3000,
          zTotTran: 2,
        },
      ],
    });
    const byId = new Map(rows.map((row) => [row.insID, row]));
    expect(byId.get('A1')).toMatchObject({ volume: 0, value: 0, trades: 0 });
    expect(byId.get('A2')).toMatchObject({ volume: 1000, value: 200000, trades: 4 });
    expect(byId.get('A3')).toMatchObject({ volume: 0, value: 0, trades: 0 });
    expect(byId.get('A4')).toMatchObject({ priceLast: 100, priceClose: 80, priceYesterday: 95 });
    expect(byId.get('A5')).toMatchObject({ priceLast: 120, priceClose: 118, dayMin: 118, dayMax: 118 });
    expect(byId.get('A6')).toMatchObject({ priceFirst: 150, priceLast: 151 });
  });

  it('تاریخچهٔ قیمت و ردیف زندهٔ بازار هم قیمت آخرین معاملهٔ خارج از بازه را اصلاح می‌کنند', () => {
    const history = normalizePriceHistory({
      closingPriceDaily: [
        {
          dEven: 20261221,
          priceMin: 22710,
          priceMax: 22710,
          pClosing: 22710,
          pDrCotVal: 21410,
          priceYesterday: 22050,
          qTotTran5J: 762599,
          qTotCap: 17318623290,
          zTotTran: 619,
        },
      ],
    });
    expect(history[0]).toMatchObject({
      close: 22710,
      last: 22710,
      volume: 762599,
      value: 17318623290,
      trades: 619,
    });

    const live = normalizeStockRow({
      insCode: '1',
      insID: 'IRO1TEST0001',
      lVal18AFC: 'آزمون',
      lVal30: 'آزمون',
      yVal: 300,
      flow: 1,
      cGrValCot: 'N1',
      pdv: 500,
      pcl: 22710,
      py: 22050,
      pmn: 22710,
      pmx: 22710,
      qtj: 100,
      qtc: 2271000,
      ztt: 5,
    });
    expect(live).toMatchObject({
      priceLast: 22710,
      priceClose: 22710,
      volume: 100,
      value: 2271000,
      trades: 5,
    });
  });
});

describe('انتخاب منبع نمایش (باز/بسته)', () => {
  const liveToday = {
    tradeDate: 20261222,
    capturedAt: '2026-12-22T07:30:00.000Z',
    fetchedAt: '2026-12-22T07:30:00.000Z',
    totalInstruments: 1,
    stocks: [
      {
        ...baseStock,
        priceLast: 200,
        bestLimits: [{ level: 1, bidQty: 100, bidPrice: 200, askQty: 0, askPrice: 0 }],
        maxAllowed: 210,
        minAllowed: 190,
      },
    ],
  };
  const dailyToday = {
    tradeDate: 20261222,
    fetchedAt: '2026-12-22T09:30:00.000Z',
    totalInstruments: 1,
    stocks: [
      {
        ...baseStock,
        priceLast: 180,
        priceClose: 179,
        volume: 900,
        value: 160000,
        bestLimits: [],
        queueUnavailable: true,
      },
    ],
  };

  it('در بازار باز، فقط اسنپ‌شات زندهٔ امروز نمایش داده می‌شود', () => {
    const display = selectSessionDisplay({
      isOpen: true,
      serverTradeDate: 20261222,
      liveSession: liveToday,
      dailySession: dailyToday,
    });
    expect(display).toMatchObject({
      source: 'live',
      isLive: true,
      isPartial: false,
      isStale: false,
      hasQueue: true,
    });
    expect(display.stocks[0].priceLast).toBe(200);
  });

  it('در بازار بسته، رکورد رسمی روزانه اولویت دارد و صف از ثبت زندهٔ همان جلسه می‌آید', () => {
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: 20261222,
      liveSession: liveToday,
      dailySession: dailyToday,
    });
    expect(display).toMatchObject({
      source: 'daily',
      isLive: false,
      isPartial: false,
      hasQueue: true,
      queueCapturedAt: '2026-12-22T07:30:00.000Z',
    });
    expect(display.stocks[0]).toMatchObject({ priceLast: 180, priceClose: 179, queueUnavailable: false });
    expect(display.stocks[0].bestLimits).toHaveLength(1);
  });

  it('اگر ثبت زندهٔ همان جلسه نباشد، صف نامشخص است و بدون صف فرض نمی‌شود', () => {
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: 20261222,
      liveSession: null,
      dailySession: dailyToday,
    });
    expect(display).toMatchObject({ source: 'daily', hasQueue: false, queueCapturedAt: null });
    expect(display.stocks[0].queueUnavailable).toBe(true);
  });

  it('اگر فقط ثبت زندهٔ ناقص همان جلسه موجود باشد، با برچسب ناقص نمایش داده می‌شود', () => {
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: 20261222,
      liveSession: liveToday,
      dailySession: null,
    });
    expect(display).toMatchObject({
      source: 'live',
      isLive: false,
      isPartial: true,
      isStale: false,
      hasQueue: true,
    });
  });

  it('اگر دادهٔ روزانه مربوط به جلسهٔ قدیمی‌تر باشد، کهنه علامت می‌خورد', () => {
    const oldDaily = { ...dailyToday, tradeDate: 20261221 };
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: 20261222,
      liveSession: null,
      dailySession: oldDaily,
    });
    expect(display).toMatchObject({ source: 'daily', tradeDate: 20261221, isStale: true });
  });

  it('در بازار باز بدون دادهٔ زندهٔ امروز، دادهٔ قبلی به‌عنوان زنده جا زده نمی‌شود', () => {
    const oldLive = { ...liveToday, tradeDate: 20261221 };
    const display = selectSessionDisplay({
      isOpen: true,
      serverTradeDate: 20261222,
      liveSession: oldLive,
      dailySession: null,
    });
    expect(display.isLive).toBe(false);
    expect(display.isStale).toBe(true);
  });
});
