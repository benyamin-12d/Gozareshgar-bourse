import { describe, expect, it } from 'vitest';
import { getMarketStatus, getTehranCompact } from '../src/domain/marketTime.js';
import {
  extractDailyVolumes,
  isOrdinaryStock,
  normalizeClientHistory,
  normalizeClientToday,
  normalizeIndexOverview,
  normalizeInstrumentInfo,
  normalizeMarketWatch,
  normalizePriceHistory,
} from '../src/domain/normalize.js';
import { enrichStock } from '../src/domain/metrics.js';
import { defaultSettings } from '../src/conditions/registry.js';

function tehranDate(iso) {
  return new Date(iso);
}

describe('ساعت بازار تهران', () => {
  it('شنبه پیش از ۰۹:۰۰ پیش از بازگشایی است', () => {
    // Saturday 2026-12-26 08:30 Asia/Tehran = 05:00 UTC
    expect(getMarketStatus(tehranDate('2026-12-26T05:00:00Z')).code).toBe('pre');
    expect(getMarketStatus(tehranDate('2026-12-26T05:00:00Z')).label).toBe('پیش از بازگشایی');
  });

  it('در ۰۹:۰۰ باز و در ۱۲:۳۰ بسته می‌شود', () => {
    // 09:00 Tehran = 05:30 UTC ; 12:29 = 08:59 UTC ; 12:30 = 09:00 UTC
    expect(getMarketStatus(tehranDate('2026-12-26T05:30:00Z')).code).toBe('open');
    expect(getMarketStatus(tehranDate('2026-12-26T08:59:00Z')).isOpen).toBe(true);
    expect(getMarketStatus(tehranDate('2026-12-26T09:00:00Z')).code).toBe('closed');
    expect(getMarketStatus(tehranDate('2026-12-26T09:00:00Z')).isOpen).toBe(false);
  });

  it('پنجشنبه و جمعه تعطیل هستند', () => {
    // Thursday 2026-12-24 10:00 Tehran = 06:30 UTC ; Friday 2026-12-25
    expect(getMarketStatus(tehranDate('2026-12-24T06:30:00Z')).code).toBe('closed');
    expect(getMarketStatus(tehranDate('2026-12-25T06:30:00Z')).code).toBe('closed');
  });

  it('تاریخ فشردهٔ تهران را درست می‌سازد', () => {
    // 2026-12-26T20:30Z is 2026-12-27 00:00 Tehran (Sunday)
    expect(getTehranCompact(tehranDate('2026-12-26T20:30:00Z'))).toBe('20261227');
  });
});

describe('نرمال‌سازی داده‌های TSETMC', () => {
  it('فیلتر سهام عادی را اعمال می‌کند', () => {
    const base = { yVal: 300, flow: 1, cGrValCot: 'N1' };
    expect(isOrdinaryStock(base)).toBe(true);
    expect(isOrdinaryStock({ ...base, yVal: 303, flow: 2 })).toBe(true);
    expect(isOrdinaryStock({ ...base, yVal: 313, flow: 4 })).toBe(true);
    expect(isOrdinaryStock({ ...base, yVal: 301 })).toBe(false);
    expect(isOrdinaryStock({ ...base, flow: 3 })).toBe(false);
    expect(isOrdinaryStock({ ...base, cGrValCot: 'F3' })).toBe(false);
    expect(isOrdinaryStock({ ...base, cGrValCot: 'G3' })).toBe(false);
    expect(isOrdinaryStock({ ...base, cGrValCot: 'U3' })).toBe(false);
  });

  it('اسنپ‌شات بازار را با نام‌های جایگزین و فیلتر سهام عادی می‌سازد', () => {
    const payload = {
      marketwatch: [
        {
          lva: 'فرآور',
          lvc: 'فرآوری مواد معدنی ایران',
          insCode: '408934423224097',
          pdv: 16400,
          pcl: 16160,
          py: 16160,
          qtj: 5000,
          qtc: 82000000,
          pe: '13.6',
          csv: '27 ',
          yVal: 300,
          flow: 1,
          cGrValCot: 'N1',
          pMax: 16960,
          pMin: 15360,
          blDs: [
            { n: 2, qmd: 100, pmd: 16000, qmo: 200, pmo: 16500 },
            { n: 1, qmd: 50, pmd: 16400, qmo: 0, pmo: 0 },
          ],
        },
        { lva: 'صندوق', lvc: 'صندوق سهامی', insCode: '1', yVal: 301, flow: 3, pe: '5', csv: '1' },
        { lva: 'اختیار', lvc: 'اختیار خرید', insCode: '2', yVal: 320, flow: 3, pe: null, csv: '1' },
        { lva: 'تابلو', lvc: 'تابلو', insCode: '3', yVal: 300, flow: 1, cGrValCot: 'F3', csv: '1' },
        {
          lva: 'زیان‌ده',
          lvc: 'سهم زیان‌ده',
          insCode: '4',
          yVal: 300,
          flow: 1,
          cGrValCot: 'N1',
          pe: '-5',
          csv: '01 ',
        },
      ],
    };
    const { stocks, totalInstruments } = normalizeMarketWatch(payload);
    expect(totalInstruments).toBe(5);
    expect(stocks).toHaveLength(2);
    const first = stocks[0];
    expect(first.symbol).toBe('فرآور');
    expect(first.priceLast).toBe(16400);
    expect(first.pe).toBeCloseTo(13.6, 5);
    expect(first.sectorCode).toBe('27');
    expect(first.bestLimits.map((level) => level.level)).toEqual([1, 2]);
    expect(first.bestLimits[0].bidQty).toBe(50);
    expect(stocks[1].pe).toBeNull();
    expect(stocks[1].sectorCode).toBe('1');
  });

  it('اطلاعات سهم و P/E مستقیم صنعت را استخراج می‌کند', () => {
    const info = normalizeInstrumentInfo({
      instrumentInfo: {
        insCode: '408934423224097',
        lVal18AFC: 'فرآور',
        lVal30: 'فرآوری مواد معدنی ایران',
        eps: { estimatedEPS: '1186', epsValue: null, sectorPE: 12.91 },
        sector: { cSecVal: '27 ', lSecVal: 'فلزات اساسي' },
        staticThreshold: { psGelStaMax: 16960, psGelStaMin: 15360 },
        qTotTran5JAvg: 19565431,
        zTitad: 5000000000,
        yVal: '300',
        flow: 1,
        cgrValCot: 'N1',
      },
    });
    expect(info.sectorCode).toBe('27');
    expect(info.sectorName).toBe('فلزات اساسی');
    expect(info.sectorPE).toBeCloseTo(12.91, 5);
    expect(info.maxAllowed).toBe(16960);
    expect(info.minAllowed).toBe(15360);
    expect(info.monthlyAvgVolume).toBe(19565431);
  });

  it('شاخص و درصد تغییر و تاریخ‌ها را نرمال می‌کند', () => {
    const overview = normalizeIndexOverview(
      {
        marketOverview: {
          indexLastValue: 1100,
          indexChange: 100,
          marketActivityDEven: 20261222,
          marketStateTitle: 'بسته',
        },
      },
      '2026-12-23T20:00:00.000Z',
    );
    expect(overview.value).toBe(1100);
    expect(overview.change).toBe(100);
    expect(overview.changePct).toBeCloseTo(10, 5);
    expect(overview.tradeDate).toBe(20261222);
  });

  it('تاریخچهٔ قیمت را نزولی مرتب می‌کند', () => {
    const rows = normalizePriceHistory({
      closingPriceDaily: [
        { dEven: 20261220, pClosing: 110, pDrCotVal: 112 },
        { dEven: 20261222, pClosing: 120, pDrCotVal: 121 },
        { dEven: 20261221, pClosing: 115, pDrCotVal: 116 },
      ],
    });
    expect(rows.map((row) => row.date)).toEqual([20261222, 20261221, 20261220]);
    expect(rows[0].close).toBe(120);
  });

  it('جریان امروز را در نبود ارزش، از حجم × VWAP برآورد و علامت‌گذاری می‌کند', () => {
    const record = normalizeClientToday(
      { clientType: { buy_I_Volume: 1000, sell_I_Volume: 500, buy_CountI: 10, sell_CountI: 5 } },
      { insCode: '1', vwap: 2000, date: 20261223, fallbackPrice: 1900 },
    );
    expect(record.estimated).toBe(true);
    expect(record.buyIndividualValue).toBe(2_000_000);
    expect(record.sellIndividualValue).toBe(1_000_000);
    expect(record.buyIndividualCount).toBe(10);

    const empty = normalizeClientToday(
      { clientType: { buy_I_Volume: 0, sell_I_Volume: 0, buy_CountI: 0, sell_CountI: 0 } },
      { insCode: '1', vwap: 2000, date: 20261223 },
    );
    expect(empty).toBeNull();
  });

  it('تاریخچهٔ جریان حقیقی را نزولی و بدون تکرار تاریخ برمی‌گرداند', () => {
    const rows = normalizeClientHistory({
      clientType: [
        { recDate: 20261221, buy_I_Value: 10, buy_I_Count: 1, sell_I_Value: 5, sell_I_Count: 1 },
        { recDate: 20261222, buy_I_Value: 20, buy_I_Count: 2, sell_I_Value: 8, sell_I_Count: 2 },
        { recDate: 20261221, buy_I_Value: 99, buy_I_Count: 1, sell_I_Value: 99, sell_I_Count: 1 },
      ],
    });
    expect(rows.map((row) => row.date)).toEqual([20261222, 20261221]);
    expect(rows[0].buyIndividualValue).toBe(20);
  });

  it('از تاریخچهٔ روزانهٔ بازار حجم، قیمت پایانی و شناسهٔ ابزار را استخراج می‌کند', () => {
    const entries = extractDailyVolumes(
      {
        closingPriceDailyHistoryWithInstDetails: [
          { insCode: '1', instrumentID: 'IRO1AAA0001', qTotTran5J: 1000, pClosing: 1200 },
          { insCode: '2', instrumentID: 'IRO1BBB0001', qTotTran5J: 0, pClosing: 900 },
          { insCode: '3', qTotTran5J: 0 },
        ],
      },
      20261222,
    );
    expect(entries).toEqual([
      ['1', 20261222, 1000, 1200, 'IRO1AAA0001'],
      ['2', 20261222, 0, 900, 'IRO1BBB0001'],
    ]);
  });
});

describe('غنی‌سازی سهم', () => {
  const stock = {
    insCode: '1',
    symbol: 'آزمون',
    name: 'آزمون',
    priceLast: 1000,
    priceClose: 990,
    priceYesterday: 980,
    sectorCode: '27',
    sectorName: '',
    pe: 10,
    bestLimits: [],
    maxAllowed: 1100,
    minAllowed: 900,
    volume: 1300,
    value: 1_300_000,
  };
  const settings = defaultSettings();

  it('P/E مستقیم صنعت را بر تخمینی ترجیح می‌دهد و gap را حساب می‌کند', () => {
    const enriched = enrichStock(stock, {
      settings,
      info: { sectorCode: '27', sectorName: 'فلزات', sectorPE: 12.5 },
      sectorEntry: { sector_pe: 20, source: 'median', sector_name: 'فلزات' },
      sectorFallback: { pe: 18 },
    });
    expect(enriched.sectorPE).toBe(12.5);
    expect(enriched.sectorPeEstimated).toBe(false);
    expect(enriched.peGap).toBeCloseTo((10 / 12.5 - 1) * 100, 5);
  });

  it('در نبود P/E مستقیم، میانهٔ صنعت را تخمینی علامت می‌زند', () => {
    const enriched = enrichStock(stock, {
      settings,
      info: { sectorCode: '27', sectorName: 'فلزات', sectorPE: null },
      sectorEntry: null,
      sectorFallback: { pe: 16 },
    });
    expect(enriched.sectorPE).toBe(16);
    expect(enriched.sectorPeEstimated).toBe(true);
  });

  it('در نبود هر دو، P/E صنعت و gap را خالی می‌گذارد', () => {
    const enriched = enrichStock(stock, { settings });
    expect(enriched.sectorPE).toBeNull();
    expect(enriched.peGap).toBeNull();
  });

  it('مبنای قیمت last و close را متفاوت محاسبه می‌کند', () => {
    const last = enrichStock(stock, { settings: { ...settings, price_basis: 'last' } });
    const close = enrichStock(stock, { settings: { ...settings, price_basis: 'close' } });
    expect(last.basisPrice).toBe(1000);
    expect(close.basisPrice).toBe(990);
    expect(last.changePct).toBeCloseTo((1000 / 980 - 1) * 100, 5);
  });
});
