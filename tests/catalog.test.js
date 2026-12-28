import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/conditions/registry.js';
import { evaluateRulesForStock, evaluateWatchlistReport } from '../src/conditions/engine.js';
import { enrichStock } from '../src/domain/metrics.js';
import {
  CATALOG_VERSION,
  buildHaltedStockFromInfo,
  catalogEntryNeedsRefresh,
  catalogVolumeStat,
  compactCatalogStock,
  isHaltedState,
  isOrdinaryInstrumentInfo,
  latestInstrumentStates,
  looksLikeOrdinaryHaltedCandidate,
  selectHaltedCatalogExtras,
} from '../src/domain/catalog.js';
import { computeRadarChangePct } from '../src/conditions/registry.js';
import {
  ORDINARY_YVALS,
  isOrdinaryStock,
  normalizeInstrumentInfo,
  normalizePriceHistory,
} from '../src/domain/normalize.js';
import { renderDailyView } from '../src/ui/dailyView.js';
import {
  renderRadarSearchResult,
  renderRadarSearchSuggestions,
  renderRadarView,
} from '../src/ui/radarView.js';

const kavanInfo = normalizeInstrumentInfo({
  instrumentInfo: {
    insCode: '29712227786531574',
    instrumentID: 'IRO1KVAN0001',
    lVal18AFC: 'كاوان',
    lVal30: 'مس كاوان نماد',
    yVal: '300',
    flow: 1,
    cgrValCot: '91',
    sector: { cSecVal: '27 ', lSecVal: 'فلزات اساسي' },
    eps: { estimatedEPS: '5613', epsValue: null, sectorPE: 12.91 },
    staticThreshold: { psGelStaMax: 66280, psGelStaMin: 59980 },
    zTitad: 2500000000,
  },
});

const kooriInfo = normalizeInstrumentInfo({
  instrumentInfo: {
    insCode: '69562625496483761',
    instrumentID: 'IRO7ROOI0001',
    lVal18AFC: 'كروي',
    lVal30: 'توسعه معادن روي ايران',
    yVal: '309',
    flow: 4,
    cgrValCot: 'C1',
    sector: { cSecVal: '13 ', lSecVal: 'استخراج كانه هاي فلزي' },
    eps: { estimatedEPS: null, epsValue: null, sectorPE: 0 },
    staticThreshold: { psGelStaMax: 10290, psGelStaMin: 9890 },
    zTitad: 10000000000,
  },
});

const kavanHistory = normalizePriceHistory({
  closingPriceDaily: [
    {
      dEven: 20261222,
      priceMin: 0,
      priceMax: 0,
      pClosing: 63130,
      pDrCotVal: 59520,
      priceYesterday: 63130,
      qTotTran5J: 0,
      qTotCap: 0,
      zTotTran: 0,
    },
    {
      dEven: 20261221,
      priceMin: 63130,
      priceMax: 63130,
      pClosing: 63130,
      pDrCotVal: 59520,
      priceYesterday: 61300,
      qTotTran5J: 3277199,
      qTotCap: 206889572870,
      zTotTran: 19959,
    },
    {
      dEven: 20261220,
      priceMin: 61300,
      priceMax: 61300,
      pClosing: 61300,
      pDrCotVal: 61300,
      priceYesterday: 59520,
      qTotTran5J: 7420102,
      qTotCap: 454852252600,
      zTotTran: 67942,
    },
    {
      dEven: 20261219,
      priceMin: 59520,
      priceMax: 59520,
      pClosing: 59520,
      pDrCotVal: 59520,
      priceYesterday: 57790,
      qTotTran5J: 2335880,
      qTotCap: 139031577600,
      zTotTran: 20482,
    },
    {
      dEven: 20261216,
      priceMin: 57790,
      priceMax: 57790,
      pClosing: 57790,
      pDrCotVal: 57790,
      priceYesterday: 56110,
      qTotTran5J: 2393354,
      qTotCap: 138311927660,
      zTotTran: 20190,
    },
  ],
});

const kooriHistory = normalizePriceHistory({
  closingPriceDaily: [
    {
      dEven: 20261222,
      priceMin: 0,
      priceMax: 0,
      pClosing: 10090,
      pDrCotVal: 10110,
      priceYesterday: 10090,
      qTotTran5J: 0,
      qTotCap: 0,
      zTotTran: 0,
    },
    {
      dEven: 20261221,
      priceMin: 0,
      priceMax: 0,
      pClosing: 10090,
      pDrCotVal: 10110,
      priceYesterday: 10090,
      qTotTran5J: 0,
      qTotCap: 0,
      zTotTran: 0,
    },
    {
      dEven: 20261219,
      priceMin: 9970,
      priceMax: 10110,
      pClosing: 10090,
      pDrCotVal: 10110,
      priceYesterday: 9920,
      qTotTran5J: 34751134,
      qTotCap: 350647451370,
      zTotTran: 983,
    },
    {
      dEven: 20261216,
      priceMin: 9830,
      priceMax: 9930,
      pClosing: 9920,
      pDrCotVal: 9930,
      priceYesterday: 9740,
      qTotTran5J: 34901754,
      qTotCap: 346264517610,
      zTotTran: 858,
    },
  ],
});

describe('پوشش بازار پایه و نمادهای متوقف', () => {
  it('کد نوع بازار پایه (309) در سبد سهام عادی پذیرفته می‌شود', () => {
    expect(ORDINARY_YVALS.has(309)).toBe(true);
    expect(isOrdinaryStock({ yVal: 309, flow: 4, cGrValCot: 'C1' })).toBe(true);
    expect(isOrdinaryStock({ yVal: 309, flow: 4, cGrValCot: 'P1' })).toBe(true);
    // صندوق‌ها همچنان خارج از سبد سهام عادی هستند.
    expect(isOrdinaryStock({ yVal: 305, flow: 2, cGrValCot: 'T1' })).toBe(false);
  });

  it('InstrumentInfo کاوان و کروی را سهام عادی می‌شناسد و insID را نگه می‌دارد', () => {
    expect(kavanInfo.insID).toBe('IRO1KVAN0001');
    expect(kooriInfo.insID).toBe('IRO7ROOI0001');
    expect(isOrdinaryInstrumentInfo(kavanInfo)).toBe(true);
    expect(isOrdinaryInstrumentInfo(kooriInfo)).toBe(true);
    const fundInfo = { yVal: 305, flow: 2, board: 'T1' };
    expect(isOrdinaryInstrumentInfo(fundInfo)).toBe(false);
  });

  it('آخرین وضعیت هر ابزار را از GetInstrumentStateTop بدون تکرار برمی‌دارد و متوقف را تشخیص می‌دهد', () => {
    const latest = latestInstrumentStates({
      instrumentState: [
        {
          idn: 1,
          dEven: 20261218,
          insCode: '29712227786531574',
          lVal18AFC: 'كاوان',
          cEtaval: 'A ',
          cEtavalTitle: 'مجاز',
        },
        {
          idn: 2,
          dEven: 20261221,
          insCode: '29712227786531574',
          lVal18AFC: 'كاوان',
          cEtaval: 'I ',
          cEtavalTitle: 'ممنوع',
        },
        {
          idn: 3,
          dEven: 20261221,
          insCode: '29712227786531574',
          lVal18AFC: 'كاوان',
          cEtaval: 'IS',
          cEtavalTitle: 'ممنوع-متوقف',
        },
        { idn: 4, dEven: 20261222, insCode: '123', lVal18AFC: 'فولاد', cEtaval: 'A ', cEtavalTitle: 'مجاز' },
      ],
    });
    expect(latest.size).toBe(2);
    expect(latest.get('29712227786531574').cEtaval).toBe('IS');
    expect(isHaltedState(latest.get('29712227786531574'))).toBe(true);
    expect(isHaltedState(latest.get('123'))).toBe(false);
  });

  it('فیلتر اولیه نامزدهای عادی متوقف، کاوان/کروی را نگه می‌دارد و صندوق/اوراق/حق تقدم را کنار می‌گذارد', () => {
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'كاوان', lVal30: 'مس كاوان نماد' })).toBe(true);
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'كروي', lVal30: 'توسعه معادن روي ايران' })).toBe(
      true,
    );
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'سپيدما4', lVal30: 'صندوق سپید دماوند' })).toBe(
      false,
    );
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'فروسح', lVal30: 'ح.فروسيليس ايران' })).toBe(false);
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'پتروپاك052', lVal30: 'مرابحه پتروپاك' })).toBe(
      false,
    );
    expect(looksLikeOrdinaryHaltedCandidate({ lVal18AFC: 'اراد1934', lVal30: 'مرابحه عام دولت' })).toBe(
      false,
    );
  });

  it('کاوان و کروی از تاریخچهٔ روزانه (با نادیده‌گرفتن ردیف‌های صفر بعد از توقف) ساخته می‌شوند', () => {
    const kavan = buildHaltedStockFromInfo(kavanInfo, kavanHistory, {
      haltedSince: 20261221,
      haltedTitle: 'ممنوع-متوقف',
    });
    expect(kavan).toMatchObject({
      insCode: '29712227786531574',
      insID: 'IRO1KVAN0001',
      symbol: 'کاوان',
      priceLast: 63130,
      priceClose: 63130,
      priceYesterday: 61300,
      volume: 3277199,
      value: 206889572870,
      trades: 19959,
      lastTradeDate: 20261221,
      halted: true,
      queueUnavailable: true,
      yVal: 300,
      flow: 1,
      sectorCode: '27',
    });
    expect(kavan.changePct).toBeUndefined();
    // P/E از EPS برآوردی InstrumentInfo محاسبه می‌شود.
    expect(kavan.pe).toBeCloseTo(63130 / 5613, 5);
    expect(kavan.catalogVolumes.slice(0, 2)).toEqual([3277199, 7420102]);
    expect(kavan.catalogCloses.slice(0, 2)).toEqual([61300, 59520]);

    const koori = buildHaltedStockFromInfo(kooriInfo, kooriHistory, { haltedSince: 20261219 });
    expect(koori).toMatchObject({
      insCode: '69562625496483761',
      insID: 'IRO7ROOI0001',
      symbol: 'کروی',
      priceLast: 10110,
      priceClose: 10090,
      priceYesterday: 9920,
      volume: 34751134,
      value: 350647451370,
      trades: 983,
      lastTradeDate: 20261219,
      halted: true,
      yVal: 309,
      flow: 4,
      board: 'C1',
      sectorCode: '13',
    });
    expect(koori.pe).toBeNull();
    expect(koori.catalogVolumes.slice(0, 2)).toEqual([34751134, 34901754]);
    expect(koori.catalogCloses[0]).toBe(9920);
  });

  it('میانگین حجم، جهش حجم، P/E صنعت و تغییر N روزهٔ رادار برای نماد متوقف از تاریخچهٔ کاتالوگ پر می‌شوند', () => {
    const settings = defaultSettings();
    const kavanStock = buildHaltedStockFromInfo(kavanInfo, kavanHistory, { haltedSince: 20261221 });
    const volumeStat = catalogVolumeStat(kavanStock, 20);
    // جلسات قبل از آخرین معامله: 7420102، 2335880، 2393354
    expect(volumeStat.avgVolume).toBeCloseTo((7420102 + 2335880 + 2393354) / 3, 3);
    expect(volumeStat.days).toBe(3);

    const enriched = enrichStock(kavanStock, {
      info: kavanInfo,
      volumeStat,
      sessionCloses: kavanStock.catalogCloses,
      settings,
    });
    expect(enriched.volumeAvg).toBeCloseTo(volumeStat.avgVolume, 3);
    expect(enriched.volumeSurgePct).toBeCloseTo((3277199 / volumeStat.avgVolume - 1) * 100, 4);
    expect(enriched.sectorPE).toBe(12.91);
    expect(enriched.peGap).toBeCloseTo((63130 / 5613 / 12.91 - 1) * 100, 4);
    expect(computeRadarChangePct(enriched, 1)).toBeCloseTo((63130 / 61300 - 1) * 100, 4);
    expect(computeRadarChangePct(enriched, 2)).toBeCloseTo((63130 / 59520 - 1) * 100, 4);

    // کروی: میانگین حجم و تغییر N روزه پر می‌شوند؛ P/E سهم واقعاً از API EPS ندارد.
    const kooriStock = buildHaltedStockFromInfo(kooriInfo, kooriHistory, { haltedSince: 20261219 });
    const kooriEnriched = enrichStock(kooriStock, {
      info: kooriInfo,
      volumeStat: catalogVolumeStat(kooriStock, 20),
      sessionCloses: kooriStock.catalogCloses,
      settings,
    });
    expect(kooriEnriched.volumeAvg).toBeCloseTo(34901754, 3);
    expect(kooriEnriched.volumeSurgePct).toBeCloseTo((34751134 / 34901754 - 1) * 100, 4);
    expect(computeRadarChangePct(kooriEnriched, 1)).toBeCloseTo((10110 / 9920 - 1) * 100, 4);
    expect(kooriEnriched.pe).toBeNull();
  });

  it('رکوردهای قدیمی کاتالوگ (بدون نسخه/میانگین حجم/تاریخچهٔ قیمت) برای بازسازی علامت می‌خورند', () => {
    expect(CATALOG_VERSION).toBeGreaterThanOrEqual(2);
    const stale = {
      insCode: '29712227786531574',
      symbol: 'کاوان',
      halted: true,
      lastTradeDate: 20261221,
      pe: null,
    };
    expect(catalogEntryNeedsRefresh(stale)).toBe(true);
    expect(
      catalogEntryNeedsRefresh({
        ...stale,
        catalogVersion: CATALOG_VERSION,
        pe: 11.25,
        catalogVolumes: [1],
        catalogCloses: [2],
      }),
    ).toBe(false);
    expect(
      catalogEntryNeedsRefresh({
        ...stale,
        catalogVersion: CATALOG_VERSION,
        catalogVolumes: [],
        catalogCloses: [2],
      }),
    ).toBe(true);

    const kavan = compactCatalogStock(
      buildHaltedStockFromInfo(kavanInfo, kavanHistory, { haltedSince: 20261221 }),
    );
    expect(kavan.catalogVersion).toBe(CATALOG_VERSION);
    expect(kavan.catalogVolumes.length).toBeGreaterThan(1);
    expect(kavan.catalogCloses.length).toBeGreaterThan(0);
    expect(kavan.pe).toBeCloseTo(63130 / 5613, 5);
    expect(catalogEntryNeedsRefresh(kavan)).toBe(false);
  });

  it('در کاتالوگ، متوقف‌های غایب از اسنپ‌شات فعال اضافه می‌شوند و نماد واچ‌لیست هم گم نمی‌شود', () => {
    const active = [{ insCode: '1', symbol: 'فولاد', halted: false }];
    const kavanEntry = compactCatalogStock(
      buildHaltedStockFromInfo(kavanInfo, kavanHistory, { haltedSince: 20261221 }),
    );
    const kooriEntry = compactCatalogStock(
      buildHaltedStockFromInfo(kooriInfo, kooriHistory, { haltedSince: 20261219 }),
    );
    const watchedActiveMeta = compactCatalogStock({
      insCode: '2',
      insID: 'X',
      symbol: 'تفيرو',
      name: 'تست',
      halted: false,
      yVal: 309,
      flow: 4,
      priceLast: 100,
      priceClose: 100,
    });
    const unwatchedMeta = compactCatalogStock({
      insCode: '3',
      insID: 'Y',
      symbol: 'سایر',
      name: 'سایر',
      halted: false,
      yVal: 300,
      flow: 1,
      priceLast: 100,
      priceClose: 100,
    });
    const activeHalted = compactCatalogStock({ ...kavanEntry, insCode: '1', symbol: 'فولاد', halted: true });
    const catalog = new Map([
      ['29712227786531574', kavanEntry],
      ['69562625496483761', kooriEntry],
      ['2', watchedActiveMeta],
      ['3', unwatchedMeta],
      ['1', activeHalted],
    ]);
    const extras = selectHaltedCatalogExtras(catalog, active, {
      watchCodes: new Set(['2']),
      watchSymbols: new Set(['تفيرو']),
    });
    expect(extras.map((item) => item.symbol).sort()).toEqual(['تفيرو', 'کروی', 'کاوان'].sort());
    expect(extras.every((item) => item.halted === true)).toBe(true);
  });

  it('برای نماد متوقف واچ‌لیست، هشدارها (از جمله نزدیک شدن به هدف) و سرانهٔ حقیقی تاریخی نمایش داده می‌شوند', () => {
    const settings = defaultSettings();
    const stock = enrichStock(buildHaltedStockFromInfo(kavanInfo, kavanHistory, { haltedSince: 20261221 }), {
      info: kavanInfo,
      settings,
      volumeStat: catalogVolumeStat(
        buildHaltedStockFromInfo(kavanInfo, kavanHistory),
        settings.volume_avg_days,
      ),
      flowRecords: [
        {
          date: 20261221,
          buyIndividualValue: 206889572870,
          buyIndividualCount: 121,
          sellIndividualValue: 80550660370,
          sellIndividualCount: 19804,
        },
        {
          date: 20261220,
          buyIndividualValue: 449335252600,
          buyIndividualCount: 316,
          sellIndividualValue: 389711501100,
          sellIndividualCount: 67493,
        },
      ],
    });
    expect(stock.changePct).toBeGreaterThan(0);
    expect(stock.flow).toBeTruthy();
    expect(stock.flow.verdict).toBe('buyer');
    const watchRow = { id: 1, symbol: 'کاوان', ins_code: stock.insCode, buy_price: 60000, sale_price: 64000 };
    const { alerts, dataWarnings } = evaluateRulesForStock(stock, watchRow, settings, {});
    expect(alerts.some((alert) => alert.id === 'near_sale_below' && alert.important === true)).toBe(true);
    expect(alerts.some((alert) => alert.id === 'near_buy_above' && alert.important === true)).toBe(true);
    expect(alerts.some((alert) => alert.id === 'real_buyer_15d')).toBe(true);
    expect(dataWarnings.some((warning) => warning.ruleId === 'halted')).toBe(false);

    const report = evaluateWatchlistReport({
      items: [{ watchlistRow: watchRow, stock }],
      settings,
      toggles: {},
    });
    expect(report.items).toHaveLength(1);
    expect(report.items[0].stock.halted).toBe(true);
    expect(report.alerts.some((alert) => alert.id === 'near_sale_below')).toBe(true);
    expect(report.dataIssues.some((issue) => issue.ruleId === 'halted')).toBe(false);

    const html = renderDailyView({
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
    });
    expect(html).toContain('stock-halted');
    expect(html).toContain('badge-halted');
    expect(html).toContain('halted-banner');
    expect(html).toContain('این نماد متوقف است');
    expect(html).toContain('کاوان');
    expect(html).toContain('سرانه خرید حقیقی:');
    expect(html).toContain('هشدارهای مهم');
    expect(html).toContain('alert-important');
    expect(html).not.toContain('قواعد هشدار قیمتی برای آن فعال نیست');
  });

  it('کاوان و کروی در رادار (لیست، جست‌وجو و گزارش سریع) با نشان متوقف دیده می‌شوند', () => {
    const settings = defaultSettings();
    const kavanRaw = buildHaltedStockFromInfo(kavanInfo, kavanHistory, { haltedSince: 20261221 });
    const kooriRaw = buildHaltedStockFromInfo(kooriInfo, kooriHistory, { haltedSince: 20261219 });
    const enrichHalted = (raw, info) =>
      enrichStock(raw, {
        info,
        volumeStat: catalogVolumeStat(raw, settings.volume_avg_days),
        sessionCloses: raw.catalogCloses,
        settings,
      });
    const kavan = enrichHalted(kavanRaw, kavanInfo);
    const koori = enrichHalted(kooriRaw, kooriInfo);
    expect(kavan.volumeAvg).toBeGreaterThan(0);
    expect(kavan.sectorPE).toBe(12.91);
    expect(kavan.pe).toBeGreaterThan(0);
    expect(koori.volumeAvg).toBeGreaterThan(0);
    const active = {
      insCode: '1',
      insID: 'IRO1FOLD0001',
      symbol: 'فولاد',
      name: 'فولاد مبارکه',
      sectorCode: '27',
      sectorName: 'فلزات اساسی',
      basisPrice: 5900,
      priceLast: 5900,
      priceClose: 5900,
      changePct: 1,
      pe: 8,
      sectorPE: 9,
      peGap: -11,
      volume: 1000,
      volumeAvg: 1000,
      volumeSurgePct: 0,
      value: 5900000,
    };
    const state = {
      view: 'radar',
      settings,
      watchlist: [],
      stocks: [active, kavan, koori],
      radarBase: [active, kavan, koori],
      radarState: { filters: null, sort: null, visibleCount: 40 },
      radarSearch: { query: '', selectedInsCode: null },
      marketIndex: null,
      sessionInfo: { tradeDate: 20261221, isLive: false, source: 'daily' },
      tradingDates: [20261221],
      snapshotFetchedAt: new Date().toISOString(),
      offline: false,
      marketError: null,
      marketLoading: false,
      derivedErrors: {},
      jobs: {},
    };
    const html = renderRadarView(state);
    expect(html).toContain('کاوان');
    expect(html).toContain('کروی');
    expect(html).toContain('badge-halted');
    expect(html).toContain('halted-chip');
    expect(html).toContain('آخرین معامله:');

    state.radarSearch.query = 'کاو';
    const suggestions = renderRadarSearchSuggestions(state);
    expect(suggestions).toContain('کاوان');

    state.radarSearch = { query: '', selectedInsCode: '69562625496483761' };
    const result = renderRadarSearchResult(state);
    expect(result).toContain('گزارش سریع');
    expect(result).toContain('کروی');
    expect(result).toContain('متوقف');
  });
});
