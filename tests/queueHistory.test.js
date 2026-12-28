import { describe, expect, it } from 'vitest';
import { queueBackfillUrls } from '../src/api.js';
import { defaultSettings } from '../src/conditions/registry.js';
import { evaluateWatchlistReport } from '../src/conditions/engine.js';
import { enrichStock } from '../src/domain/metrics.js';
import {
  buildQueueWindowDates,
  computeQueueHistoryDay,
  detectHistoricalQueue,
  normalizeStaticThreshold,
  parseHhmmss,
  summarizeQueueHistory,
} from '../src/domain/queueHistory.js';
import { renderDailyView, renderQueueHistoryControl } from '../src/ui/dailyView.js';

function event(refID, hEven, number, bidQty, bidPrice, askQty, askPrice) {
  return {
    refID,
    hEven,
    number,
    qTitMeDem: bidQty,
    pMeDem: bidPrice,
    qTitMeOf: askQty,
    pMeOf: askPrice,
  };
}

describe('تاریخچهٔ صف: پنجره، دفتر سفارش و اپیزودها', () => {
  it('hEven پنج‌رقمی و شش‌رقمی را به ثانیه تبدیل می‌کند', () => {
    expect(parseHhmmss(60127)).toBe(6 * 3600 + 1 * 60 + 27);
    expect(parseHhmmss(84501)).toBe(8 * 3600 + 45 * 60 + 1);
    expect(parseHhmmss(131141)).toBe(13 * 3600 + 11 * 60 + 41);
    expect(parseHhmmss('')).toBeNull();
  });

  it('پنجرهٔ ۳۰ روز معاملاتی را از تاریخ‌های قبل از جلسهٔ مرجع می‌سازد', () => {
    const dates = [20261222, 20261221, 20261220, 20261219, 20261218];
    expect(buildQueueWindowDates(dates, 20261222, 2)).toEqual([20261221, 20261220]);
    // جلسهٔ مرجع تعطیل/بیرون از لیست است: ۳ تاریخ آخر قبل از آن.
    expect(buildQueueWindowDates(dates, 20261224, 3)).toEqual([20261222, 20261221, 20261220]);
    expect(buildQueueWindowDates([], 20261224, 30)).toEqual([]);
  });

  it('سطح مجاز همان تاریخ را از staticThreshold انتخاب می‌کند', () => {
    const payload = {
      staticThreshold: [
        { dEven: 20261220, psGelStaMax: 61300, psGelStaMin: 57740 },
        { dEven: 20261221, psGelStaMax: 63130, psGelStaMin: 59470 },
      ],
    };
    expect(normalizeStaticThreshold(payload, 20261221)).toEqual({ maxAllowed: 63130, minAllowed: 59470 });
    expect(normalizeStaticThreshold(payload, 20261222)).toBeNull();
  });

  it('صف خرید و فروش را از بهترین سطح دفتر سفارش با سقف/کف مجاز تشخیص می‌دهد', () => {
    const buyLevels = [
      { bidQty: 500, bidPrice: 1100, askQty: 0, askPrice: 0 },
      { bidQty: 100, bidPrice: 1090, askQty: 0, askPrice: 0 },
    ];
    expect(detectHistoricalQueue(buyLevels, 1100, 900)).toEqual({ side: 'buy', volume: 500 });
    const buyWithSellAtCeiling = [{ bidQty: 500, bidPrice: 1100, askQty: 20, askPrice: 1100 }];
    expect(detectHistoricalQueue(buyWithSellAtCeiling, 1100, 900)).toEqual({ side: 'none', volume: 0 });
    const sellLevels = [
      { bidQty: 0, bidPrice: 0, askQty: 200, askPrice: 900 },
      { bidQty: 10, bidPrice: 890, askQty: 50, askPrice: 910 },
    ];
    expect(detectHistoricalQueue(sellLevels, 1100, 900)).toEqual({ side: 'sell', volume: 200 });
  });

  it('delta دفتر سفارش را بازسازی می‌کند، اپیزودها و سقف حجم هر سمت را می‌سازد و خارج از پنجره را نادیده می‌گیرد', () => {
    const payload = {
      bestLimitsHistory: [
        // قبل از پنجرهٔ ۸:۳۰: فقط وضعیت پایه را می‌سازد (شمارش snapshot ندارد)
        event(1, 80500, 1, 100, 1100, 0, 0),
        // همان refID دو سطح را با هم به‌روزرسانی می‌کند؛ سطح ۱ از قبل carry-forward می‌شود.
        event(2, 90000, 2, 5, 1050, 0, 0),
        event(2, 90000, 3, 0, 0, 0, 0),
        // افزایش حجم صف خرید در همان اپیزود
        event(3, 90100, 1, 700, 1100, 0, 0),
        // فروش در سقف مجاز ⇒ صف خرید پایان اپیزود اول (peak=700)
        event(4, 90200, 1, 0, 0, 100, 1100),
        // صف فروش در کف مجاز (200)؛ سفارش خرید سطح ۲ هم لغو/صفر می‌شود
        event(5, 90300, 2, 0, 0, 0, 0),
        event(5, 90300, 1, 0, 0, 200, 900),
        // بازگشت به صف خرید (اپیزود دوم، 400)
        event(6, 90400, 1, 400, 1100, 0, 0),
        // بعد از پنجرهٔ ۱۲:۳۵ نباید شمرده شود
        event(7, 130500, 1, 900, 1100, 0, 0),
      ],
    };
    const result = computeQueueHistoryDay(payload, 1100, 900);
    expect(result).toMatchObject({
      buyPeak: 700,
      sellPeak: 200,
      buyEpisodes: 2,
      sellEpisodes: 1,
      snapshots: 5,
      empty: false,
    });
    expect(computeQueueHistoryDay({ bestLimitsHistory: [] }, 1100, 900)).toMatchObject({
      buyPeak: 0,
      sellPeak: 0,
      empty: true,
    });
  });

  it('میانگین فقط روی روزهای صف‌دار همان سمت در پنجره محاسبه می‌شود', () => {
    const rows = [
      { buyPeak: 120, sellPeak: 0 },
      { buyPeak: 0, sellPeak: 500 },
      { buyPeak: 80, sellPeak: 0 },
      { buyPeak: 100, sellPeak: 300 },
    ];
    const buy = summarizeQueueHistory(rows, 'buy', 30);
    expect(buy.count).toBe(3);
    expect(buy.avgVolume).toBeCloseTo(100, 5);
    expect(buy.windowDays).toBe(30);
    const sell = summarizeQueueHistory(rows, 'sell', 30);
    expect(sell.count).toBe(2);
    expect(sell.avgVolume).toBeCloseTo(400, 5);
    expect(summarizeQueueHistory([], 'buy', 30)).toMatchObject({ count: 0, avgVolume: 0 });
  });

  it('URLهای backfill به CDN درست اشاره می‌کنند', () => {
    const urls = queueBackfillUrls('29712227786531574', 20261221);
    expect(urls.history).toBe('https://cdn.tsetmc.com/api/BestLimits/29712227786531574/20261221');
    expect(urls.threshold).toBe(
      'https://cdn.tsetmc.com/api/MarketData/GetStaticThreshold/29712227786531574/20261221',
    );
  });
});

function makeQueueStock({
  volume = 500_000_000,
  queueActive = true,
  queueStats = { avgVolume: 400_000_000, count: 25 },
  queueCoverage = null,
} = {}) {
  const base = {
    insCode: '29712227786531574',
    insID: 'IRO1KVAN0001',
    symbol: 'آبادا',
    name: 'توليد نيروي برق آبادان',
    priceLast: 22710,
    priceClose: 22710,
    priceYesterday: 22050,
    priceFirst: 22710,
    dayMax: 22710,
    dayMin: 22710,
    maxAllowed: 22710,
    minAllowed: 21390,
    volume: 762599,
    value: 17318623290,
    trades: 619,
    pe: 10,
    eps: null,
    shares: null,
    sectorCode: '27',
    yVal: 300,
    flow: 1,
    board: 'N1',
    bestLimits: queueActive
      ? [{ level: 1, bidQty: volume, bidPrice: 22710, askQty: 0, askPrice: 0 }]
      : [{ level: 1, bidQty: volume, bidPrice: 22000, askQty: 100, askPrice: 22710 }],
    queueUnavailable: false,
    sectorName: '',
    sectorPe: 12,
    sectorPeEstimated: false,
  };
  const settings = defaultSettings();
  return enrichStock(base, {
    info: { sectorPE: 12, sectorCode: '27', sectorName: 'فلزات' },
    sectorEntry: { sector_name: 'فلزات', sector_pe: 12, source: 'direct' },
    volumeStat: { avgVolume: 1000, days: 20 },
    queueStats: queueActive ? queueStats : null,
    queueCoverage,
    settings,
  });
}

describe('کارت گزارش روزانه: وضعیت صف و کنترل backfill', () => {
  const renderCard = (stock, stateOverrides = {}) => {
    const settings = defaultSettings();
    const watchRow = {
      id: 1,
      symbol: stock.symbol,
      ins_code: stock.insCode,
      buy_price: null,
      sale_price: null,
    };
    const report = evaluateWatchlistReport({
      items: [{ watchlistRow: watchRow, stock }],
      settings,
      toggles: {},
    });
    const state = {
      view: 'daily',
      watchlist: [watchRow],
      settings,
      stocks: [stock],
      report,
      snapshotFetchedAt: new Date().toISOString(),
      offline: false,
      marketError: null,
      marketLoading: false,
      sessionInfo: null,
      derivedErrors: {},
      jobs: {},
      queueCoverage: new Map([[String(stock.insCode), { total: 30, cached: 12, missing: 18 }]]),
      queueBackfill: null,
      ...stateOverrides,
    };
    return renderDailyView(state);
  };

  it('حجم صف، میانگین پنجره و درصد تغییر را نشان می‌دهد و «میانگین قیمت صف» را حذف کرده است', () => {
    const html = renderCard(makeQueueStock());
    expect(html).toContain('صف خرید');
    expect(html).toContain('میانگین ۳۰ روزهٔ صف (۲۵ روز صف‌دار):');
    expect(html).toContain('تغییر حجم صف:');
    expect(html).toContain('+۲۵٪');
    expect(html).not.toContain('میانگین قیمت صف');
    expect(html).toContain('queue-backfill-btn');
    expect(html).toContain('تاریخچهٔ صف چیست؟');
    expect(html).toContain('روزهای صف‌دار هم‌جهت');
  });

  it('در نبود روز صف‌دار قبلی وقتی تاریخچه کامل است، متن صریح «ثبت نشده» نشان می‌دهد', () => {
    const completeCoverage = { total: 30, cached: 30, missing: 0 };
    const html = renderCard(
      makeQueueStock({ queueStats: { avgVolume: 0, count: 0 }, queueCoverage: completeCoverage }),
      { queueCoverage: new Map([[String(makeQueueStock().insCode), completeCoverage]]) },
    );
    expect(html).toContain('در ۳۰ روز معاملاتی قبل، روز صف‌دار خرید ثبت نشده است.');
    expect(html).not.toContain('میانگین قیمت صف');
  });

  it('وقتی تاریخچهٔ صف هنوز کامل دانلود نشده، به‌جای «ثبت نشده» پیام تکمیل تاریخچه نشان می‌دهد', () => {
    const html = renderCard(
      makeQueueStock({
        queueStats: { avgVolume: 0, count: 0 },
        queueCoverage: { total: 30, cached: 0, missing: 30 },
      }),
    );
    expect(html).toContain(
      'تاریخچهٔ صف ۳۰ روزه هنوز کامل دریافت نشده است، برای دریافت/تکمیل تاریخچه، بر روی دکمه ساخت تاریخچهٔ صف ۳۰ روزه در کارت نماد کلیک کنید.',
    );
    expect(html).not.toContain('روز صف‌دار خرید ثبت نشده است.');
  });

  it('کنترل backfill وضعیت پوشش، پیشرفت و کامل‌بودن را درست نشان می‌دهد', () => {
    const stock = makeQueueStock();
    const state = {
      queueCoverage: new Map([[String(stock.insCode), { total: 30, cached: 12, missing: 18 }]]),
      queueBackfill: null,
    };
    const partial = renderQueueHistoryControl(stock, state);
    expect(partial).toContain('تاریخچهٔ صف: ۱۲ از ۳۰ روز موجود');
    expect(partial).toContain('تکمیل تاریخچهٔ صف (۱۸ روز غایب)');
    expect(partial).toContain('queue-backfill-btn');
    const running = renderQueueHistoryControl(stock, {
      ...state,
      queueBackfill: {
        running: true,
        jobId: 'j1',
        insCode: stock.insCode,
        symbol: 'آبادا',
        total: 18,
        done: 7,
        failed: 1,
      },
    });
    expect(running).toContain('در حال ساخت تاریخچهٔ صف: ۷ از ۱۸ روز');
    expect(running).toContain('cancel-queue-backfill');
    expect(running).toContain('queue-cancel-btn');
    const complete = renderQueueHistoryControl(stock, {
      ...state,
      queueCoverage: new Map([[String(stock.insCode), { total: 30, cached: 30, missing: 0 }]]),
    });
    expect(complete).toContain('تاریخچهٔ صف ۳۰ روز اخیر کامل است');
  });
});
