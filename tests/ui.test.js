import { describe, expect, it } from 'vitest';
import { RULES, defaultSettings } from '../src/conditions/registry.js';
import { normalizeIndexOverview } from '../src/domain/normalize.js';
import {
  renderRadarSearchResult,
  renderRadarSearchSuggestions,
  renderRadarView,
} from '../src/ui/radarView.js';
import { renderDailyView } from '../src/ui/dailyView.js';
import { renderNotices, renderHeader } from '../src/ui/chrome.js';
import { resolveSessionTargetDate, selectSessionDisplay } from '../src/domain/session.js';

const dailyStocks = [
  {
    insCode: '1',
    insID: 'IRO1AAA0001',
    symbol: 'آزمون',
    name: 'آزمایشی',
    priceLast: 100,
    priceClose: 100,
    priceYesterday: 95,
    volume: 10,
    value: 1000,
    trades: 2,
    bestLimits: [],
    queueUnavailable: true,
    maxAllowed: null,
    minAllowed: null,
    sectorCode: '27',
    yVal: 300,
    flow: 1,
    board: 'N1',
  },
];
const dailySession = (tradeDate) => ({
  tradeDate,
  fetchedAt: '2026-12-21T08:00:00.000Z',
  stocks: dailyStocks,
  totalInstruments: 1,
});
describe('تعیین جلسهٔ مرجع (اصلاح پیام آخرین جلسه)', () => {
  it('وقتی marketActivityDEven جلوتر ولی بدون معامله/ارزش است، جلسهٔ واقعی موجود (۰۹/۳۰) را انتخاب می‌کند', () => {
    const overview = normalizeIndexOverview({
      marketOverview: {
        indexLastValue: 1000,
        indexChange: 0,
        marketState: 'F',
        marketStateTitle: 'بسته',
        marketActivityDEven: 20261222,
        marketActivityZTotTran: 0,
        marketActivityQTotCap: 0,
      },
    });
    expect(overview).toMatchObject({ tradeDate: 20261222, activityTrades: 0, activityValue: 0 });
    const target = resolveSessionTargetDate({
      indexOverview: overview,
      liveOpen: false,
      todayCompact: 20261224,
      overviewTradeDate: overview.tradeDate,
      dailySession: dailySession(20261221),
      liveSession: null,
    });
    expect(target).toBe(20261221);
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: target,
      dailySession: dailySession(20261221),
      liveSession: null,
    });
    expect(display).toMatchObject({ tradeDate: 20261221, source: 'daily', isStale: false });
  });

  it('اگر معامله/ارزش همان تاریخ مثبت باشد، همان تاریخ جلسهٔ مرجع می‌ماند', () => {
    const target = resolveSessionTargetDate({
      indexOverview: { activityTrades: 1250, activityValue: 9_000_000_000 },
      liveOpen: false,
      todayCompact: 20261224,
      overviewTradeDate: 20261222,
      dailySession: dailySession(20261221),
      liveSession: null,
    });
    expect(target).toBe(20261222);
    const display = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: target,
      dailySession: dailySession(20261221),
      liveSession: null,
    });
    expect(display.isStale).toBe(true);
  });

  it('در نبود هر رکورد، تاریخ سرور برای تلاش اولیه حفظ می‌شود و در حالت باز همان امروز است', () => {
    expect(
      resolveSessionTargetDate({
        indexOverview: { activityTrades: 0, activityValue: 0 },
        overviewTradeDate: 20261222,
        todayCompact: 20261224,
        dailySession: null,
        liveSession: null,
      }),
    ).toBe(20261222);
    expect(
      resolveSessionTargetDate({
        liveOpen: true,
        overviewTradeDate: 20261224,
        todayCompact: 20261224,
      }),
    ).toBe(20261224);
  });

  it('در سناریوی ۰۹/۳۰ دیگر پیام «ممکن است آخرین جلسهٔ بازار نباشد» نمایش داده نمی‌شود', () => {
    const html = renderNotices({
      offline: false,
      marketError: null,
      stocks: [{}],
      view: 'radar',
      derivedErrors: {},
      sessionInfo: { tradeDate: 20261221, isLive: false, isPartial: false, isStale: false, hasQueue: true },
    });
    expect(html).not.toContain('ممکن است آخرین جلسهٔ بازار نباشد');
    expect(html).not.toContain('جدیدتر هنوز در دسترس نیست');
    const staleHtml = renderNotices({
      offline: false,
      marketError: null,
      stocks: [{}],
      view: 'radar',
      derivedErrors: {},
      sessionInfo: { tradeDate: 20261221, isLive: false, isPartial: false, isStale: true, hasQueue: true },
    });
    expect(staleHtml).toContain('جدیدتر هنوز در دسترس نیست');
    expect(staleHtml).not.toContain('ممکن است آخرین جلسهٔ بازار نباشد');
  });

  it('هدر تاریخ جلسهٔ نمایش‌داده‌شده را بر تاریخ خام سرور مقدم می‌داند', () => {
    const html = renderHeader({
      now: new Date('2026-12-24T10:00:00Z'),
      marketStatus: { code: 'closed', label: 'بسته', isOpen: false },
      marketIndex: { value: 1000, change: 0, changePct: 0, tradeDate: 20261222 },
      sessionInfo: { tradeDate: 20261221, isLive: false, source: 'daily' },
      stocks: [{}],
      snapshotFetchedAt: '2026-12-21T08:00:00.000Z',
      tradingDates: [20261222, 20261221],
    });
    expect(html).toContain('آخرین جلسه:');
    expect(html).toContain('۱۴۰۵/۰۹/۳۰');
    expect(html).not.toContain('۱۴۰۵/۱۰/۰۱');
  });
});

describe('هشدارهای مهم نزدیک شدن به قیمت هدف', () => {
  it('هر چهار قاعده important هستند ولی severity آن‌ها warning می‌ماند', () => {
    const ids = ['near_sale_below', 'near_sale_above', 'near_buy_above', 'near_buy_below'];
    for (const id of ids) {
      const rule = RULES.find((item) => item.id === id);
      expect(rule, id).toBeTruthy();
      expect(rule.important, id).toBe(true);
      expect(rule.severity, id).toBe('warning');
    }
    const farRule = RULES.find((item) => item.id === 'above_sale_far');
    expect(farRule.important).toBeFalsy();
  });

  it('نتیجهٔ ارزیابی قاعدهٔ مهم پرچم important را در خروجی هشدار منتقل می‌کند', () => {
    const rule = RULES.find((item) => item.id === 'near_sale_below');
    const stock = { symbol: 'آزمون', basisPrice: 100 };
    const result = rule.evaluate(stock, defaultSettings(), { sale_price: 108 }, {});
    expect(result).toMatchObject({
      triggered: true,
      id: 'near_sale_below',
      severity: 'warning',
      important: true,
    });
  });

  it('گزارش روزانه هشدارهای مهم را جدا و بالای بقیه هشدارها با کلاس‌های قرمز نمایش می‌دهد', () => {
    const important = {
      id: 'near_sale_below',
      severity: 'warning',
      important: true,
      badge: 'نزدیک فروش',
      symbol: 'فولاد',
      title: 'نزدیک شدن به قیمت هدف فروش',
      message: 'پیام مهم',
      basisPrice: 1000,
      target: 1050,
      distancePct: 5,
    };
    const other = {
      id: 'real_buyer_15d',
      severity: 'warning',
      important: false,
      badge: 'سرانه خرید حقیقی بیشتر',
      symbol: 'فولاد',
      title: 'برتری سرانه',
      message: 'پیام دیگر',
    };
    const counts = {
      total: 1,
      positive: 0,
      negative: 0,
      buyQueues: 0,
      sellQueues: 0,
      warnings: 2,
      alerts: 0,
      infos: 0,
      nearSale: 1,
      nearBuy: 0,
      unavailable: 0,
    };
    const state = {
      view: 'daily',
      watchlist: [{ id: 1, symbol: 'فولاد' }],
      settings: defaultSettings(),
      stocks: [{}],
      report: { alerts: [other, important], counts, items: [], dataIssues: [] },
      snapshotFetchedAt: '2026-12-21T08:00:00.000Z',
      offline: false,
      marketError: null,
      marketLoading: false,
      sessionInfo: null,
      derivedErrors: {},
      jobs: {},
    };
    const html = renderDailyView(state);
    const importantPos = html.indexOf('هشدارهای مهم · نزدیک شدن به قیمت هدف');
    const otherPos = html.indexOf('هشدارها و اخطارها');
    expect(importantPos).toBeGreaterThan(-1);
    expect(otherPos).toBeGreaterThan(importantPos);
    expect(html).toContain('alert-important');
    expect(html).toContain('badge-important');
    expect(html).toContain('sev-important');
    expect(html).toContain('هشدار مهم');
  });
});

describe('گروه‌بندی «هشدارها و اخطارها» بر اساس نماد', () => {
  const counts = {
    total: 2,
    positive: 0,
    negative: 0,
    buyQueues: 0,
    sellQueues: 0,
    warnings: 4,
    alerts: 1,
    infos: 0,
    nearSale: 0,
    nearBuy: 0,
    unavailable: 0,
  };
  const alerts = [
    {
      id: 'a1',
      severity: 'alert',
      important: false,
      badge: 'جهش صف خرید',
      symbol: 'فولاد',
      insCode: '1',
      title: 'a',
      message: 'متن ۱',
    },
    {
      id: 'w1',
      severity: 'warning',
      important: false,
      badge: 'سرانه خرید',
      symbol: 'فولاد',
      insCode: '1',
      title: 'w',
      message: 'متن ۲',
    },
    {
      id: 'w2',
      severity: 'warning',
      important: false,
      badge: 'P/E ارزان‌تر',
      symbol: 'خودرو',
      insCode: '2',
      title: 'w',
      message: 'متن ۳',
    },
  ];
  const baseState = (overrides = {}) => ({
    view: 'daily',
    watchlist: [
      { id: 1, symbol: 'فولاد' },
      { id: 2, symbol: 'خودرو' },
    ],
    settings: defaultSettings(),
    stocks: [{}],
    report: { alerts, counts, items: [], dataIssues: [] },
    snapshotFetchedAt: '2026-12-21T08:00:00.000Z',
    offline: false,
    marketError: null,
    marketLoading: false,
    sessionInfo: null,
    derivedErrors: {},
    jobs: {},
    ui: { modal: null, sheet: null, alertGroupOverrides: new Map() },
    ...overrides,
  });

  it('برای چند نماد، همه گروه‌ها بسته‌اند و فقط ردیف نماد + شمارش‌ها دیده می‌شود', () => {
    const html = renderDailyView(baseState());
    expect((html.match(/class="alert-group(?:\s|")/g) || []).length).toBe(2);
    expect((html.match(/alert-group-body/g) || []).length).toBe(0);
    expect(html).not.toContain('class="alert-card');
    expect(html).toContain('toggle-alert-group');
    expect(html).toContain('alert-groups-all');
    expect(html).toContain('۱ اخطار');
    expect(html).toContain('هشدار');
    expect(html).toContain('data-group-key="1"');
    expect(html).toContain('data-group-key="2"');
  });

  it('گروه باز فقط کارت‌های همان نماد را نشان می‌دهد و بخش هشدارهای مهم دست‌نخورده می‌ماند', () => {
    const important = {
      id: 'near_sale_below',
      severity: 'warning',
      important: true,
      badge: 'نزدیک فروش',
      symbol: 'فولاد',
      insCode: '1',
      title: 'نزدیک هدف',
      message: 'مهم',
    };
    const html = renderDailyView(
      baseState({
        report: {
          alerts: [important, ...alerts],
          counts: { ...counts, warnings: 5 },
          items: [],
          dataIssues: [],
        },
        ui: { modal: null, sheet: null, alertGroupOverrides: new Map([['1', true]]) },
      }),
    );
    expect(html).toContain('هشدارهای مهم · نزدیک شدن به قیمت هدف');
    expect(html).toContain('alert-important');
    const bodyOpen = html.indexOf('class="alert-group-body"');
    expect(bodyOpen).toBeGreaterThan(-1);
    expect(html).toContain('متن ۱');
    expect(html).toContain('متن ۲');
    expect(html).not.toContain('متن ۳');
    // گروه خودرو بسته مانده است.
    expect(html).toContain('data-group-key="2" aria-expanded="false"');
  });

  it('با یک گروه، همان گروه به‌صورت پیش‌فرض باز است', () => {
    const html = renderDailyView(
      baseState({
        report: {
          alerts: alerts.filter((alert) => alert.insCode === '1'),
          counts: { ...counts, warnings: 1, alerts: 1 },
          items: [],
          dataIssues: [],
        },
      }),
    );
    expect((html.match(/alert-group-body/g) || []).length).toBe(1);
    expect(html).toContain('متن ۱');
    expect(html).toContain('متن ۲');
    expect(html).not.toContain('alert-groups-all');
  });
});

describe('جست‌وجوی رادار و چیپ تغییر N روزه', () => {
  const radarStock = (overrides = {}) => ({
    insCode: '1',
    insID: 'IRO1FOLD0001',
    symbol: 'فولاد',
    name: 'فولاد مبارکه اصفهان',
    sectorCode: '27',
    sectorName: 'فلزات اساسی',
    basisPrice: 5900,
    priceLast: 5900,
    priceClose: 5860,
    changePct: 1.2,
    pe: 8,
    sectorPE: 9,
    peGap: -11.1,
    volume: 1000,
    volumeAvg: 800,
    volumeAvgDays: 20,
    volumeSurgePct: 25,
    value: 5_900_000,
    sessionCloses: Array.from({ length: 20 }, (_, index) => (index === 15 ? 5000 : 5500)),
    ...overrides,
  });

  const baseState = (filters) => ({
    view: 'radar',
    settings: defaultSettings(),
    watchlist: [],
    stocks: [{}],
    radarBase: [
      radarStock(),
      radarStock({
        insCode: '2',
        insID: 'IRO1SSCO0001',
        symbol: 'سيسكو',
        name: 'فولاد سيرجان',
        basisPrice: 8300,
        priceLast: 8300,
        changePct: -0.5,
      }),
    ],
    radarState: { filters, sort: null, visibleCount: 40 },
    radarSearch: { query: '', selectedInsCode: null },
    marketIndex: null,
    sessionInfo: { tradeDate: 20261221, isLive: false, source: 'daily' },
    tradingDates: [20261221],
    snapshotFetchedAt: '2026-12-21T08:00:00.000Z',
    offline: false,
    marketError: null,
    marketLoading: false,
    derivedErrors: {},
    jobs: {},
  });

  it('در حالت عادی کادر جست‌وجو در رادار هست ولی چیپ تغییر N روزه وقتی فیلتر تغییر قیمت غیرفعال است نمایش داده نمی‌شود', () => {
    const html = renderRadarView(
      baseState({ change_pct: { enabled: false, min: null, max: null, days: 16 } }),
    );
    expect(html).toContain('id="radar-search"');
    expect(html).not.toContain('change-nday');
  });

  it('با فعال بودن فیلتر درصد تغییر قیمت، چیپ «تغییر ۱۶ روزه» با مقدار محاسبه‌شده روی کارت‌ها می‌آید', () => {
    const html = renderRadarView(
      baseState({ change_pct: { enabled: true, min: null, max: null, days: 16 } }),
    );
    expect(html).toContain('change-nday');
    expect(html).toContain('تغییر ۱۶ روزه');
    // priceLast 5900 / past close 5000 - 1 = +18%
    expect(html).toContain('+۱۸٪');
  });

  it('جست‌وجو با نماد یا نام، پیشنهاد می‌دهد و انتخاب آن همان کارت رادار را در گزارش سریع نشان می‌دهد', () => {
    const state = baseState({ change_pct: { enabled: false, min: null, max: null, days: 16 } });
    state.radarSearch.query = 'سیرجان';
    const suggestions = renderRadarSearchSuggestions(state);
    expect(suggestions).toContain('pick-radar-search');
    expect(suggestions).toContain('سيسكو');
    expect(suggestions).not.toContain('>فولاد<');

    state.radarSearch = { query: '', selectedInsCode: '1' };
    const result = renderRadarSearchResult(state);
    expect(result).toContain('گزارش سریع');
    expect(result).toContain('radar-card');
    expect(result).toContain('فولاد');
    expect(result).toContain('clear-radar-search');
  });
});
