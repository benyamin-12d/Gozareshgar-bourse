import { describe, expect, it } from 'vitest';
import {
  RULES,
  RULE_DEFAULTS,
  computeRadarChangePct,
  createDefaultRadarFilters,
  defaultSettings,
} from '../src/conditions/registry.js';
import {
  applyRadarFilters,
  evaluateRulesForStock,
  evaluateWatchlistReport,
} from '../src/conditions/engine.js';
import { computeNdayChange, detectQueue, summarizeFlow } from '../src/domain/metrics.js';
import { comparePersian } from '../src/utils/format.js';

const settingDefaults = defaultSettings();

function rule(id) {
  const found = RULES.find((item) => item.id === id);
  if (!found) throw new Error(`rule ${id} not found`);
  return found;
}

function baseStock(overrides = {}) {
  return {
    insCode: '1001',
    symbol: 'آزمون',
    name: 'سهم آزمایشی',
    priceLast: 1000,
    priceClose: 1000,
    priceYesterday: 990,
    basisPrice: 1000,
    changePct: 1,
    pe: 12,
    sectorCode: '27',
    sectorPE: 10,
    sectorPeEstimated: false,
    peGap: 20,
    volume: 1300,
    volumeAvg: 1000,
    volumeAvgDays: 20,
    volumeSurgePct: 30,
    value: 1_000_000_000,
    queue: { active: false, side: 'none', volume: 0, avgPrice: null, hasData: true },
    queueStats: null,
    flow: null,
    maxAllowed: 1100,
    minAllowed: 900,
    bestLimits: [],
    sessionCloses: null,
    ...overrides,
  };
}

function withNdayChange(overrides = {}, changePct = 0, days = 16) {
  const priceLast = overrides.priceLast ?? 1000;
  const pastClose = priceLast / (1 + changePct / 100);
  return baseStock({
    priceLast,
    sessionCloses: Array.from({ length: days }, () => pastClose),
    ...overrides,
  });
}

function row(overrides = {}) {
  return {
    id: 1,
    symbol: 'آزمون',
    buy_price: null,
    sale_price: null,
    pe_cond_dir: null,
    pe_cond_pct: null,
    ...overrides,
  };
}

describe('قاعدهٔ جهش حجم معاملات', () => {
  it('حجم ۱۳۰۰ در برابر میانگین ۱۰۰۰ با آستانهٔ ۳۰٪ فعال می‌شود', () => {
    const stock = baseStock({ volume: 1300, volumeAvg: 1000, volumeSurgePct: 30 });
    const result = rule('volume_surge_trading').evaluate(stock, settingDefaults, row(), {});
    expect(result?.triggered).toBe(true);
    expect(result?.surgePct).toBeCloseTo(30, 5);
  });

  it('حجم ۱۲۹۹ در برابر میانگین ۱۰۰۰ با آستانهٔ ۳۰٪ فعال نمی‌شود', () => {
    const surge = (1299 / 1000 - 1) * 100;
    const stock = baseStock({ volume: 1299, volumeAvg: 1000, volumeSurgePct: surge });
    const result = rule('volume_surge_trading').evaluate(stock, settingDefaults, row(), {});
    expect(result).toBeNull();
  });

  it('اگر میانگین حجم موجود نباشد هشداری نمی‌دهد', () => {
    const stock = baseStock({ volumeAvg: null, volumeSurgePct: null });
    expect(rule('volume_surge_trading').evaluate(stock, settingDefaults, row(), {})).toBeNull();
  });
});

describe('آستانه‌های مستقل خرید و فروش', () => {
  it('آستانهٔ فروش ۵٪ و خرید ۵٪ مستقل عمل می‌کنند', () => {
    const settings = { ...settingDefaults, near_sale_threshold_pct: 5, near_buy_threshold_pct: 5 };
    const stock = baseStock({ basisPrice: 100 });
    const targetRow = row({ sale_price: 110, buy_price: 100 });

    expect(rule('near_sale_below').evaluate(stock, settings, targetRow, {})).toBeNull();
    expect(rule('near_buy_above').evaluate(stock, settings, targetRow, {})?.triggered).toBe(true);

    const relaxedSale = { ...settings, near_sale_threshold_pct: 10.5 };
    expect(rule('near_sale_below').evaluate(stock, relaxedSale, targetRow, {})?.triggered).toBe(true);
    expect(
      rule('near_buy_above').evaluate(stock, { ...relaxedSale, near_buy_threshold_pct: 0.5 }, targetRow, {})
        ?.triggered,
    ).toBe(true);
  });

  it('نزدیک شدن از پایین و عبور از قیمت فروش را درست تشخیص می‌دهد', () => {
    const stock = baseStock({ basisPrice: 100 });
    expect(
      rule('near_sale_below').evaluate(stock, settingDefaults, row({ sale_price: 109 }), {})?.triggered,
    ).toBe(true);
    expect(
      rule('above_sale_far').evaluate(stock, settingDefaults, row({ sale_price: 80 }), {})?.triggered,
    ).toBe(true);
    expect(rule('above_sale_far').evaluate(stock, settingDefaults, row({ sale_price: 95 }), {})).toBeNull();
    expect(
      rule('near_sale_above').evaluate(stock, settingDefaults, row({ sale_price: 95 }), {})?.triggered,
    ).toBe(true);
  });

  it('نزدیک شدن به قیمت خرید از بالا و پایین و فاصلهٔ زیاد را درست تشخیص می‌دهد', () => {
    const above = baseStock({ basisPrice: 105 });
    const below = baseStock({ basisPrice: 95 });
    const far = baseStock({ basisPrice: 80 });
    expect(
      rule('near_buy_above').evaluate(above, settingDefaults, row({ buy_price: 100 }), {})?.triggered,
    ).toBe(true);
    expect(
      rule('near_buy_below').evaluate(below, settingDefaults, row({ buy_price: 100 }), {})?.triggered,
    ).toBe(true);
    expect(rule('below_buy_far').evaluate(far, settingDefaults, row({ buy_price: 100 }), {})?.triggered).toBe(
      true,
    );
    expect(rule('below_buy_far').severity).toBe('info');
  });

  it('در نبود تارگت یا قیمت مبنای معتبر هشداری تولید نمی‌شود', () => {
    const stock = baseStock({ basisPrice: 100 });
    expect(
      rule('near_sale_below').evaluate(stock, settingDefaults, row({ sale_price: null }), {}),
    ).toBeNull();
    expect(
      rule('near_buy_above').evaluate(
        baseStock({ basisPrice: 0 }),
        settingDefaults,
        row({ buy_price: 100 }),
        {},
      ),
    ).toBeNull();
  });
});

describe('شرط P/E اختصاصی سهم (نزدیک شدن به P/E صنعت مثل قیمت هدف)', () => {
  // مرجع: P/E صنعت = ۲۰، آستانه = ۱۰٪ ⇒ مرز نزدیکی ۱۸ (۱۰٪ کمتر) و مرز عبور نزدیک ۲۲ (۱۰٪ بیشتر)
  const evalPe = (pe, direction, threshold = 10, sectorPE = 20) =>
    rule('pe_sector_custom').evaluate(
      baseStock({ pe, sectorPE }),
      settingDefaults,
      row({ pe_cond_dir: direction, pe_cond_pct: threshold }),
      {},
    );

  it('جهت ارزان‌تر: محدودهٔ ۱۸ تا ۲۰ نزدیک‌شدن/رسیدن و ۲۰ تا ۲۲ عبور نزدیک است', () => {
    const at18 = evalPe(18, 'cheaper');
    expect(at18).toMatchObject({ triggered: true, kind: 'near-approach', severity: 'warning' });
    expect(at18.gap).toBeCloseTo(-10, 5);

    const at19 = evalPe(19, 'cheaper');
    expect(at19).toMatchObject({ triggered: true, kind: 'near-approach', severity: 'warning' });
    expect(at19.gap).toBeCloseTo(-5, 5);

    const at20 = evalPe(20, 'cheaper');
    expect(at20).toMatchObject({ triggered: true, kind: 'reach', severity: 'warning' });

    const at205 = evalPe(20.5, 'cheaper');
    expect(at205).toMatchObject({ triggered: true, kind: 'near-cross', severity: 'warning' });

    const at22 = evalPe(22, 'cheaper');
    expect(at22).toMatchObject({ triggered: true, kind: 'near-cross', severity: 'warning' });
  });

  it('جهت ارزان‌تر: P/E خیلی ارزان‌تر از ۱۸ هشدار ندارد و بیش از ۲۲ عبور دور (اطلاع) است', () => {
    expect(evalPe(17.9, 'cheaper')).toBeNull();
    expect(evalPe(15, 'cheaper')).toBeNull();
    expect(evalPe(8, 'cheaper', 20, 10)).toMatchObject({ triggered: true, kind: 'near-approach' });
    expect(evalPe(22.1, 'cheaper')).toMatchObject({ triggered: true, kind: 'far-cross', severity: 'info' });
  });

  it('جهت گران‌تر آینهٔ رفتار است: ۲۰ تا ۲۲ نزدیک‌شدن از بالا، ۱۸ تا ۲۰ عبور نزدیک و زیر ۱۸ دور', () => {
    expect(evalPe(20.5, 'expensive')).toMatchObject({
      triggered: true,
      kind: 'near-approach',
      severity: 'warning',
    });
    expect(evalPe(22, 'expensive')).toMatchObject({
      triggered: true,
      kind: 'near-approach',
      severity: 'warning',
    });
    expect(evalPe(19, 'expensive')).toMatchObject({
      triggered: true,
      kind: 'near-cross',
      severity: 'warning',
    });
    expect(evalPe(18, 'expensive')).toMatchObject({
      triggered: true,
      kind: 'near-cross',
      severity: 'warning',
    });
    expect(evalPe(22.1, 'expensive')).toBeNull();
    expect(evalPe(17.9, 'expensive')).toMatchObject({ triggered: true, kind: 'far-cross', severity: 'info' });
  });

  it('مرز دقیق آستانه شامل است و جهت/آستانهٔ نامعتبر یا شرط نداشتن چیزی تولید نمی‌کند', () => {
    expect(evalPe(18, 'cheaper', 10).kind).toBe('near-approach');
    expect(evalPe(22, 'cheaper', 10).kind).toBe('near-cross');
    expect(
      rule('pe_sector_custom').evaluate(
        baseStock({ pe: 12, sectorPE: 10 }),
        settingDefaults,
        row({ pe_cond_dir: null, pe_cond_pct: null }),
        {},
      ),
    ).toBeNull();
    expect(evalPe(18, 'cheaper', 0)).toBeNull();
    expect(evalPe(18, 'invalid', 10)).toBeNull();
  });

  it('در نبود P/E سهم یا صنعت، بدون هشدار خطای داده را گزارش می‌کند', () => {
    const missing = rule('pe_sector_custom').evaluate(
      baseStock({ pe: null, sectorPE: 20 }),
      settingDefaults,
      row({ pe_cond_dir: 'cheaper', pe_cond_pct: 10 }),
      {},
    );
    expect(missing).toMatchObject({ triggered: false });
    expect(missing.dataWarning).toContain('P/E');
    const report = evaluateWatchlistReport({
      items: [
        {
          watchlistRow: row({ id: 1, symbol: 'دارای شرط', pe_cond_dir: 'cheaper', pe_cond_pct: 10 }),
          stock: { ...baseStock({ pe: null, sectorPE: 20 }), symbol: 'دارای شرط' },
        },
      ],
      settings: settingDefaults,
      toggles: { ...RULE_DEFAULTS },
    });
    expect(report.alerts.filter((alert) => alert.id === 'pe_sector_custom')).toHaveLength(0);
    expect(report.dataIssues.some((issue) => /P\/E/.test(issue.message))).toBe(true);
  });

  it('در گزارش فقط روی سهم دارای شرط اختصاصی برقرار هشدار تولید می‌کند', () => {
    const near = baseStock({ pe: 20.5, sectorPE: 20 });
    const report = evaluateWatchlistReport({
      items: [
        {
          watchlistRow: row({ id: 1, symbol: 'دارای شرط', pe_cond_dir: 'expensive', pe_cond_pct: 10 }),
          stock: { ...near, symbol: 'دارای شرط' },
        },
        { watchlistRow: row({ id: 2, symbol: 'بدون شرط' }), stock: { ...near, symbol: 'بدون شرط' } },
      ],
      settings: settingDefaults,
      toggles: { ...RULE_DEFAULTS },
    });
    const peAlerts = report.alerts.filter((alert) => alert.id === 'pe_sector_custom');
    expect(peAlerts).toHaveLength(1);
    expect(peAlerts[0].symbol).toBe('دارای شرط');
    expect(peAlerts[0].badge).toBe('نزدیک P/E صنعت (گران‌تر)');
  });

  it('عبور دور به‌عنوان اطلاع‌رسانی (severity info) تولید می‌شود', () => {
    const alert = evaluateRulesForStock(
      baseStock({ symbol: 'گران', pe: 23, sectorPE: 20 }),
      { pe_cond_dir: 'cheaper', pe_cond_pct: 10 },
      settingDefaults,
      {},
    ).alerts.find((item) => item.id === 'pe_sector_custom');
    expect(alert).toBeTruthy();
    expect(alert.severity).toBe('info');
    expect(alert.badge).toBe('عبور از P/E صنعت');
  });
});

describe('قاعدهٔ جهش حجم صف', () => {
  it('با تاریخچهٔ کافی و جهش ۳۰٪ فعال می‌شود و پیام دقیق می‌دهد', () => {
    const stock = baseStock({
      queue: { active: true, side: 'buy', volume: 1300, avgPrice: 1100, hasData: true },
      queueStats: { avgVolume: 1000, count: 5 },
    });
    const result = rule('queue_volume_surge').evaluate(stock, settingDefaults, row(), {});
    expect(result?.triggered).toBe(true);
    expect(result?.surgePct).toBeCloseTo(30, 5);
    expect(result?.historyDays).toBe(5);
    const message = rule('queue_volume_surge').message(result, stock);
    expect(message).toContain('حجم صف خرید');
    expect(message).toContain('بیشتر از میانگین ۵ روز صف‌دار قبلی است');
    expect(message).not.toContain('میانگین قیمت');
  });

  it('با یک روز صف‌دار در پنجره میانگین ساخته می‌شود ولی با نبود روز صف‌دار هشدار می‌دهد', () => {
    const oneDay = baseStock({
      queue: { active: true, side: 'sell', volume: 1500, avgPrice: 900, hasData: true },
      queueStats: { avgVolume: 1000, count: 1 },
    });
    expect(rule('queue_volume_surge').evaluate(oneDay, settingDefaults, row(), {})?.triggered).toBe(true);

    const none = baseStock({
      queue: { active: true, side: 'buy', volume: 5000, avgPrice: 1100, hasData: true },
      queueStats: { avgVolume: 0, count: 0 },
    });
    const result = rule('queue_volume_surge').evaluate(none, settingDefaults, row(), {});
    expect(result?.triggered).toBe(false);
    expect(result?.dataWarning).toContain('روز صف‌دار خرید');
    expect(result?.dataWarning).toContain('۳۰');
  });

  it('اگر تاریخچهٔ صف هنوز کامل دانلود نشده باشد، پیام «روز صف‌دار ثبت نشده» نمی‌دهد', () => {
    const pending = baseStock({
      queue: { active: true, side: 'buy', volume: 5000, avgPrice: 1100, hasData: true },
      queueStats: null,
      queueCoverage: { total: 30, cached: 0, missing: 30 },
    });
    const result = rule('queue_volume_surge').evaluate(pending, settingDefaults, row(), {});
    expect(result?.triggered).toBe(false);
    expect(result?.dataWarning).toContain(
      'تاریخچهٔ صف ۳۰ روزه هنوز کامل دریافت نشده است، برای دریافت/تکمیل تاریخچه، بر روی دکمه ساخت تاریخچهٔ صف ۳۰ روزه در کارت نماد کلیک کنید.',
    );
    expect(result?.dataWarning).not.toContain('روز صف‌دار خرید');
  });

  it('بدون صف فعال نتیجه‌ای ندارد', () => {
    const stock = baseStock({
      queue: { active: false, side: 'none', volume: 0, avgPrice: null, hasData: true },
      queueStats: { avgVolume: 1000, count: 10 },
    });
    expect(rule('queue_volume_surge').evaluate(stock, settingDefaults, row(), {})).toBeNull();
  });
});

describe('تشخیص صف و جریان حقیقی', () => {
  it('صف خرید را در سقف مجاز و بدون فروش قابل معامله تشخیص می‌دهد', () => {
    const stock = baseStock({
      priceLast: 1100,
      maxAllowed: 1100,
      minAllowed: 900,
      bestLimits: [
        { level: 1, bidQty: 1200, bidPrice: 1100, askQty: 0, askPrice: 0 },
        { level: 2, bidQty: 300, bidPrice: 1090, askQty: 0, askPrice: 0 },
      ],
    });
    const queue = detectQueue(stock);
    expect(queue.side).toBe('buy');
    expect(queue.active).toBe(true);
    expect(queue.volume).toBe(1200);
    expect(queue.avgPrice).toBeCloseTo(1100, 5);
  });

  it('با وجود سفارش فروش در سقف مجاز، صف خرید نیست', () => {
    const stock = baseStock({
      priceLast: 1100,
      maxAllowed: 1100,
      minAllowed: 900,
      bestLimits: [
        { level: 1, bidQty: 1200, bidPrice: 1100, askQty: 50, askPrice: 1100 },
        { level: 2, bidQty: 0, bidPrice: 0, askQty: 0, askPrice: 0 },
      ],
    });
    const queue = detectQueue(stock);
    expect(queue.side).toBe('none');
    expect(queue.active).toBe(false);
  });

  it('صف فروش را آینهٔ صف خرید تشخیص می‌دهد', () => {
    const stock = baseStock({
      priceLast: 900,
      maxAllowed: 1100,
      minAllowed: 900,
      bestLimits: [
        { level: 1, bidQty: 0, bidPrice: 0, askQty: 800, askPrice: 900 },
        { level: 2, bidQty: 0, bidPrice: 0, askQty: 200, askPrice: 910 },
      ],
    });
    const queue = detectQueue(stock);
    expect(queue.side).toBe('sell');
    expect(queue.active).toBe(true);
    expect(queue.volume).toBe(800);
  });

  it('جمع سرانهٔ خریدار و فروشنده را در N روز محاسبه می‌کند', () => {
    const records = [
      {
        date: 20261222,
        buyIndividualValue: 200,
        buyIndividualCount: 2,
        sellIndividualValue: 100,
        sellIndividualCount: 2,
      },
      {
        date: 20261221,
        buyIndividualValue: 100,
        buyIndividualCount: 2,
        sellIndividualValue: 100,
        sellIndividualCount: 2,
      },
      {
        date: 20261220,
        buyIndividualValue: 1000,
        buyIndividualCount: 2,
        sellIndividualValue: 1000,
        sellIndividualCount: 2,
      },
    ];
    const flow = summarizeFlow(records, 2);
    expect(flow.buyerSum).toBeCloseTo(150, 5);
    expect(flow.sellerSum).toBeCloseTo(100, 5);
    expect(flow.verdict).toBe('buyer');
    expect(flow.validDays).toBe(2);
  });

  it('برتری سرانه را فقط وقتی اعمال می‌کند که از آستانهٔ درصدی عبور کند', () => {
    const records = [
      {
        date: 20261222,
        buyIndividualValue: 280,
        buyIndividualCount: 2,
        sellIndividualValue: 200,
        sellIndividualCount: 2,
      },
    ];
    const below = summarizeFlow(records, 1, 50);
    expect(below.dominancePct).toBeCloseTo(40, 5);
    expect(below.verdict).toBe('equal');

    const above = summarizeFlow(records, 1, 30);
    expect(above.verdict).toBe('buyer');
  });

  it('درصد تغییر N روزه را از قیمت آخرین معامله نسبت به قیمت پایانی N روز قبل حساب می‌کند', () => {
    const stock = { priceLast: 1000, priceClose: 990, sessionCloses: [900, 800, 700] };
    expect(computeRadarChangePct(stock, 1)).toBeCloseTo((1000 / 900 - 1) * 100, 5);
    expect(computeRadarChangePct(stock, 3)).toBeCloseTo((1000 / 700 - 1) * 100, 5);
    expect(computeRadarChangePct(stock, 4)).toBeNull();
  });

  it('تغییر N روزه را از تاریخچهٔ قیمت محاسبه می‌کند', () => {
    const history = [
      { close: 120, last: 120 },
      { close: 110, last: 110 },
      { close: 100, last: 100 },
    ];
    expect(computeNdayChange(history, 2)).toBeCloseTo(20, 5);
    expect(computeNdayChange(history, 5)).toBeNull();
  });
});

describe('رادار بازار', () => {
  const settings = settingDefaults;
  const stocks = [
    withNdayChange(
      { insCode: '1', symbol: 'فولاد', peGap: 25, volumeSurgePct: 50, value: 5e9, sectorCode: '27', pe: 10 },
      3,
    ),
    withNdayChange(
      { insCode: '2', symbol: 'خودرو', peGap: -30, volumeSurgePct: 10, value: 2e9, sectorCode: '34', pe: 5 },
      -1,
    ),
    withNdayChange(
      {
        insCode: '3',
        symbol: 'شستا',
        peGap: null,
        volumeSurgePct: 80,
        value: 8e9,
        sectorCode: '56',
        pe: null,
      },
      5,
    ),
    withNdayChange(
      { insCode: '4', symbol: 'کگل', peGap: 10, volumeSurgePct: 30, value: 1e9, sectorCode: '27', pe: 8 },
      0.5,
    ),
  ];

  it('بدون فیلتر، ترتیب پیش‌فرض الفبایی بر اساس نماد است', () => {
    const result = applyRadarFilters(stocks, null, null, settings);
    const expected = [...stocks]
      .sort((a, b) => comparePersian(a.symbol, b.symbol))
      .map((item) => item.symbol);
    expect(result.map((item) => item.symbol)).toEqual(expected);
  });

  it('فیلتر جهش حجم فقط پس از فعال شدن اعمال می‌شود', () => {
    const empty = createDefaultRadarFilters();
    const none = applyRadarFilters(stocks, empty, null, settings);
    expect(none).toHaveLength(4);

    const filters = createDefaultRadarFilters();
    filters.volume_surge.enabled = true;
    filters.volume_surge.minPct = 30;
    const filtered = applyRadarFilters(stocks, filters, null, settings);
    expect(filtered.map((item) => item.symbol).sort()).toEqual(['شستا', 'فولاد', 'کگل'].sort());
  });

  it('فیلتر P/E ارزان‌تر و مرتب‌سازی جهش حجم را درست اعمال می‌کند', () => {
    const filters = createDefaultRadarFilters();
    filters.pe_gap.enabled = true;
    filters.pe_gap.mode = 'cheaper';
    filters.pe_gap.threshold = 20;
    const filtered = applyRadarFilters(stocks, filters, { field: 'volumeSurge', dir: 'desc' }, settings);
    expect(filtered.map((item) => item.symbol)).toEqual(['خودرو']);
  });

  it('فقط سهم‌های دارای P/E و بازهٔ تغییر قیمت N روزه را فیلتر و مرتب می‌کند', () => {
    const filters = createDefaultRadarFilters();
    filters.only_pe.enabled = true;
    filters.change_pct.enabled = true;
    filters.change_pct.days = 16;
    filters.change_pct.min = 0;
    filters.change_pct.max = 4;
    const filtered = applyRadarFilters(stocks, filters, { field: 'changePct', dir: 'desc' }, settings);
    expect(filtered.map((item) => item.symbol)).toEqual(['فولاد', 'کگل']);

    const shortFilters = createDefaultRadarFilters();
    shortFilters.change_pct.enabled = true;
    shortFilters.change_pct.days = 20;
    shortFilters.change_pct.min = 0;
    shortFilters.change_pct.max = 4;
    const noHistory = applyRadarFilters(stocks, shortFilters, null, settings);
    expect(noHistory).toHaveLength(0);
  });

  it('فیلتر صنعت و حداقل ارزش معاملات را اعمال می‌کند', () => {
    const filters = createDefaultRadarFilters();
    filters.sector.enabled = true;
    filters.sector.sectorCode = '27';
    filters.min_value.enabled = true;
    filters.min_value.minBillion = 3;
    const filtered = applyRadarFilters(stocks, filters, null, settings);
    expect(filtered.map((item) => item.symbol)).toEqual(['فولاد']);
  });
});

describe('موتور گزارش واچ‌لیست', () => {
  it('هشدارها و شمارنده‌ها را بر اساس قواعد فعال تولید می‌کند', () => {
    const stock = baseStock({ volume: 1300, volumeAvg: 1000, volumeSurgePct: 30, basisPrice: 100 });
    const report = evaluateWatchlistReport({
      items: [{ watchlistRow: row({ sale_price: 110, buy_price: 95 }), stock }],
      settings: settingDefaults,
      toggles: { ...RULE_DEFAULTS, volume_surge_trading: false },
    });
    expect(report.counts.total).toBe(1);
    expect(report.counts.nearSale).toBe(1);
    expect(report.alerts.some((alert) => alert.id === 'volume_surge_trading')).toBe(false);
    expect(report.alerts.some((alert) => alert.id === 'near_sale_below')).toBe(true);
  });

  it('قاعدهٔ غیرفعال هیچ هشداری تولید نمی‌کند', () => {
    const stock = baseStock({
      queue: { active: true, side: 'buy', volume: 1500, avgPrice: 1100, hasData: true },
      queueStats: { avgVolume: 1000, count: 10 },
    });
    // volume=1500 vs avg=1000 => +50% >= 30
    const enabled = evaluateRulesForStock(stock, row(), settingDefaults, { ...RULE_DEFAULTS });
    const disabled = evaluateRulesForStock(stock, row(), settingDefaults, {
      ...RULE_DEFAULTS,
      queue_volume_surge: false,
    });
    expect(enabled.alerts.some((alert) => alert.id === 'queue_volume_surge')).toBe(true);
    expect(disabled.alerts.some((alert) => alert.id === 'queue_volume_surge')).toBe(false);
  });
});
