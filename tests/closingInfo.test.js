import { describe, expect, it } from 'vitest';
import { normalizeClosingInfoStock } from '../src/domain/normalize.js';
import { renderHeader, renderNotices } from '../src/ui/chrome.js';

const kavanBase = {
  insCode: '29712227786531574',
  insID: 'IRO1KVAN0001',
  symbol: 'کاوان',
  name: 'مس کاوان نماد',
  priceLast: 63130,
  priceClose: 63130,
  priceYesterday: 61300,
  priceFirst: 63130,
  dayMax: 63130,
  dayMin: 63130,
  volume: 3277199,
  value: 206889572870,
  trades: 19959,
  pe: 11.25,
  eps: 5613,
  shares: 2500000000,
  sectorCode: '27',
  yVal: 300,
  flow: 1,
  board: 'N1',
  maxAllowed: 66280,
  minAllowed: 59980,
  bestLimits: [{ level: 1, bidQty: 500, bidPrice: 66280, askQty: 0, askPrice: 0 }],
  queueUnavailable: false,
};

const kavanClosingPayload = {
  closingPriceInfo: {
    instrumentState: { cEtaval: 'A ', cEtavalTitle: 'مجاز' },
    finalLastDate: 20261226,
    dEven: 20261226,
    hEven: 154112,
    priceMin: 66280,
    priceMax: 66280,
    priceYesterday: 63130,
    priceFirst: 66280,
    pClosing: 66280,
    // عمداً خارج از بازهٔ روز (مثل پاسخ واقعی کاوان) برای تست reconcile
    pDrCotVal: 59520,
    qTotTran5J: 2886755,
    qTotCap: 191334121400,
    zTotTran: 13241,
  },
};

describe('دادهٔ پایانی تک‌نماد (GetClosingPriceInfo) به‌عنوان fallback واچ‌لیست', () => {
  it('دادهٔ پایان جلسهٔ کاوان را اعتبارسنجی و pDrCotVal خراب را با pClosing جایگزین می‌کند', () => {
    const stock = normalizeClosingInfoStock(kavanClosingPayload, {
      date: 20261226,
      baseStock: kavanBase,
      previousStock: { ...kavanBase, volume: 100 },
      previousDate: 20261224,
      watchlistRow: { symbol: 'کاوان', ins_code: kavanBase.insCode },
    });
    expect(stock).toMatchObject({
      insCode: kavanBase.insCode,
      insID: kavanBase.insID,
      symbol: 'کاوان',
      name: 'مس کاوان نماد',
      priceLast: 66280,
      priceClose: 66280,
      priceYesterday: 63130,
      priceFirst: 66280,
      dayMax: 66280,
      dayMin: 66280,
      volume: 2886755,
      value: 191334121400,
      trades: 13241,
      pe: 11.25,
      sectorCode: '27',
      closingInfoApplied: true,
      closingInfoDate: 20261226,
    });
    // bestLimits پایه برای حفظ صف ثبت‌شدهٔ همان جلسه باقی می‌ماند.
    expect(stock.bestLimits).toHaveLength(1);
  });

  it('تاریخ ناهماهنگ یا قیمت پایانی نامعتبر را رد می‌کند', () => {
    expect(
      normalizeClosingInfoStock(kavanClosingPayload, { date: 20261225, baseStock: kavanBase }),
    ).toBeNull();
    expect(
      normalizeClosingInfoStock(
        { closingPriceInfo: { ...kavanClosingPayload.closingPriceInfo, pClosing: 0 } },
        { date: 20261226, baseStock: kavanBase },
      ),
    ).toBeNull();
  });

  it('در برابر دادهٔ ریست‌شدهٔ همان جلسه محافظت می‌کند', () => {
    const resetPayload = {
      closingPriceInfo: {
        ...kavanClosingPayload.closingPriceInfo,
        qTotTran5J: 0,
        qTotCap: 0,
        zTotTran: 0,
      },
    };
    expect(
      normalizeClosingInfoStock(resetPayload, {
        date: 20261226,
        baseStock: kavanBase,
        previousStock: { ...kavanBase, volume: 500000, value: 1000000, trades: 10 },
        previousDate: 20261226,
      }),
    ).toBeNull();
    // اگر ثبت زندهٔ همان روز وجود نداشته، صفرها پذیرفته می‌شوند (روز بدون معاملهٔ احتمالی).
    expect(
      normalizeClosingInfoStock(resetPayload, {
        date: 20261226,
        baseStock: kavanBase,
        previousStock: { ...kavanBase, volume: 500000 },
        previousDate: 20261224,
      }),
    ).toMatchObject({ volume: 0, value: 0, trades: 0, priceClose: 66280 });
  });

  it('پیام و برچسب اطلاعات پایانی تک‌نمادها را به‌جای «فقط ثبت زنده» نشان می‌دهد', () => {
    const sessionInfo = {
      tradeDate: 20261226,
      source: 'closing_info',
      isLive: false,
      isPartial: true,
      isStale: false,
      hasQueue: true,
      closingInfo: {
        date: 20261226,
        fetchedAt: '2026-12-26T15:20:00.000Z',
        count: 1,
        baseDate: 20261224,
      },
    };
    const noticeHtml = renderNotices({
      offline: false,
      marketError: null,
      stocks: [{}],
      view: 'daily',
      derivedErrors: {},
      sessionInfo,
    });
    expect(noticeHtml).toContain('فایل رسمی پایان جلسهٔ');
    expect(noticeHtml).toContain('اطلاعات پایانی تک‌نمادها');
    expect(noticeHtml).toContain('سایر نمادها از رکورد جلسهٔ');
    expect(noticeHtml).not.toContain('در دسترس نیست؛ آخرین ثبت زنده');

    const headerHtml = renderHeader({
      now: new Date('2026-12-26T15:25:00Z'),
      marketStatus: { code: 'closed', label: 'بسته', isOpen: false },
      marketIndex: { value: 1000, change: 0, changePct: 0, tradeDate: 20261226 },
      sessionInfo,
      stocks: [{}],
      snapshotFetchedAt: '2026-12-26T15:20:00.000Z',
      tradingDates: [20261226],
    });
    expect(headerHtml).toContain('اطلاعات پایانی ۱ نماد');
    expect(headerHtml).not.toContain('ثبت جلسهٔ');
  });
});
