import { describe, expect, it } from 'vitest';
import {
  RADAR_FILTERS,
  RADAR_FILTER_MAP,
  RADAR_SORT_OPTIONS,
  RULE_MAP,
  computeRadarChangePct,
  createDefaultRadarFilters,
  createRadarDraft,
  defaultSettings,
  normalizeSettingValue,
} from '../src/conditions/registry.js';

describe('registry helpers', () => {
  it('normalizes setting values and rejects invalid ones', () => {
    expect(normalizeSettingValue('unknown_key', 10)).toBeNull();
    expect(normalizeSettingValue('near_sale_threshold_pct', 0.01)).toBeNull();
    expect(normalizeSettingValue('near_sale_threshold_pct', 101)).toBeNull();
    expect(normalizeSettingValue('price_basis', 'open')).toBeNull();
    expect(normalizeSettingValue('price_basis', 'close')).toBe('close');
    expect(normalizeSettingValue('near_sale_threshold_pct', '۱۲')).toBe(12);
  });

  it('computes radar N-day change from priceLast/close and sessionCloses', () => {
    expect(computeRadarChangePct({ priceLast: 110, sessionCloses: [100, 90] }, 2)).toBeCloseTo(22.22, 2);
    expect(computeRadarChangePct({ priceLast: 0, priceClose: 110, sessionCloses: [100] }, 1)).toBeCloseTo(
      10,
      6,
    );
    expect(computeRadarChangePct({ priceLast: 110 }, 1)).toBeNull();
    expect(computeRadarChangePct({ priceLast: 110, sessionCloses: [100] }, 0)).toBeNull();
  });

  it('produces flow rule messages for seller/equal/buyer states', () => {
    const settings = defaultSettings();
    const sellerStock = {
      symbol: 'آزمون',
      flow: {
        verdict: 'seller',
        validDays: 3,
        estimated: true,
        buyerSum: 100,
        sellerSum: 300,
        days: 15,
        dominancePct: 200,
      },
    };
    const seller = RULE_MAP.get('real_seller_15d').evaluate(sellerStock, settings, {});
    expect(seller.badge).toBe('سرانه فروش حقیقی بیشتر');
    expect(seller.message).toContain('شامل دادهٔ برآوردی امروز');
    const equalStock = {
      symbol: 'آزمون',
      flow: { verdict: 'equal', validDays: 2, estimated: false, buyerSum: 100, sellerSum: 100, days: 15 },
    };
    const equal = RULE_MAP.get('real_equal').evaluate(equalStock, settings, {});
    expect(equal.badge).toBe('سرانه حقیقی برابر');
    expect(equal.message).toContain('آزمون');
    expect(RULE_MAP.get('real_buyer_15d').evaluate(equalStock, settings, {})).toBeNull();
  });

  it('returns null from rules when target values are absent', () => {
    const settings = defaultSettings();
    const stock = { symbol: 'آزمون', basisPrice: 100 };
    expect(RULE_MAP.get('near_buy_above').evaluate(stock, settings, {})).toBeNull();
    expect(RULE_MAP.get('near_sale_above').evaluate(stock, settings, {})).toBeNull();
  });
});

describe('RADAR_FILTERS validation/describe/evaluate', () => {
  const settings = defaultSettings();
  const stock = {
    symbol: 'فولاد',
    pe: 8,
    peGap: -20,
    volumeSurgePct: 50,
    sessionCloses: [100, 90, 80],
    priceLast: 120,
    value: 50_000_000_000,
    sectorCode: '27',
  };

  it('handles pe_gap filter branches', () => {
    const filter = RADAR_FILTER_MAP.get('pe_gap');
    expect(filter.validate({ enabled: false })).toBeNull();
    expect(filter.validate({ enabled: true, threshold: 0 })).toContain('بزرگ‌تر از صفر');
    expect(filter.validate({ enabled: true, threshold: 10 })).toBeNull();
    expect(filter.describe({ enabled: true, mode: 'expensive', threshold: 10 })).toContain('گران‌تر');
    expect(filter.evaluate(stock, { enabled: false })).toBe(true);
    expect(filter.evaluate({ ...stock, peGap: null }, { enabled: true, threshold: 10 })).toBe(false);
    expect(filter.evaluate(stock, { enabled: true, threshold: 0 })).toBe(true);
    expect(filter.evaluate(stock, { enabled: true, mode: 'cheaper', threshold: 10 })).toBe(true);
    expect(filter.evaluate(stock, { enabled: true, mode: 'expensive', threshold: 10 })).toBe(false);
  });

  it('handles volume_surge filter branches including prepareDraft and label', () => {
    const filter = RADAR_FILTER_MAP.get('volume_surge');
    expect(filter.prepareDraft({ enabled: false, minPct: null }, settings)).toEqual({
      enabled: false,
      minPct: settings.volume_surge_pct,
    });
    expect(filter.prepareDraft({ enabled: true, minPct: 12 }, settings).minPct).toBe(12);
    expect(filter.validate({ enabled: false })).toBeNull();
    expect(filter.validate({ enabled: true, minPct: -1 })).toContain('صفر یا بزرگ‌تر');
    expect(filter.validate({ enabled: true, minPct: 0 }, settings)).toBeNull();
    expect(filter.describe({ enabled: true, minPct: null }, settings)).toContain('جهش حجم');
    expect(filter.fields[0].label_fa({ settings })).toContain('میانگین');
    expect(filter.evaluate(stock, { enabled: false }, settings)).toBe(true);
    expect(filter.evaluate({ ...stock, volumeSurgePct: null }, { enabled: true, minPct: 10 }, settings)).toBe(
      false,
    );
    expect(filter.evaluate(stock, { enabled: true, minPct: 10 }, settings)).toBe(true);
    expect(filter.evaluate(stock, { enabled: true, minPct: 80 }, settings)).toBe(false);
  });

  it('handles change_pct filter branches', () => {
    const filter = RADAR_FILTER_MAP.get('change_pct');
    expect(filter.validate({ enabled: false })).toBeNull();
    expect(filter.validate({ enabled: true, days: 0, min: 1 })).toContain('صحیح');
    expect(filter.validate({ enabled: true, days: 2, min: null, max: null })).toContain('حداقل یا حداکثر');
    expect(filter.validate({ enabled: true, days: 2, min: 5, max: 1 })).toContain('بیشتر');
    expect(filter.validate({ enabled: true, days: 2, min: 1, max: 5 })).toBeNull();
    expect(filter.describe({ enabled: true, days: 2, min: 1, max: 5 })).toContain('حداقل');
    expect(filter.describe({ enabled: true, days: 0, min: null, max: null })).not.toContain('روزه');
    expect(filter.evaluate(stock, { enabled: false })).toBe(true);
    expect(filter.evaluate(stock, { enabled: true, days: 2, min: 10, max: null })).toBe(true);
    expect(filter.evaluate(stock, { enabled: true, days: 2, min: null, max: 10 })).toBe(false);
    expect(
      filter.evaluate({ ...stock, sessionCloses: [] }, { enabled: true, days: 2, min: 0, max: null }),
    ).toBe(false);
  });

  it('handles min_value, sector and only_pe branches', () => {
    const minValue = RADAR_FILTER_MAP.get('min_value');
    expect(minValue.validate({ enabled: false })).toBeNull();
    expect(minValue.validate({ enabled: true, minBillion: 0 })).toContain('بزرگ‌تر از صفر');
    expect(minValue.describe({ enabled: true, minBillion: 20 })).toContain('میلیارد ریال');
    expect(minValue.evaluate(stock, { enabled: false })).toBe(true);
    expect(minValue.evaluate({ ...stock, value: NaN }, { enabled: true, minBillion: 10 })).toBe(false);
    expect(minValue.evaluate(stock, { enabled: true, minBillion: 'bad' })).toBe(true);
    expect(minValue.evaluate(stock, { enabled: true, minBillion: 10 })).toBe(true);
    expect(minValue.evaluate(stock, { enabled: true, minBillion: 100 })).toBe(false);

    const sector = RADAR_FILTER_MAP.get('sector');
    expect(sector.validate({ enabled: false })).toBeNull();
    expect(sector.validate({ enabled: true, sectorCode: '' })).toContain('انتخاب');
    expect(sector.validate({ enabled: true, sectorCode: '27' })).toBeNull();
    expect(
      sector.describe({ enabled: true, sectorCode: '27' }, settings, { sectorLabel: () => 'فلزات' }),
    ).toContain('فلزات');
    expect(sector.describe({ enabled: true, sectorCode: '27' })).toContain('27');
    expect(sector.evaluate(stock, { enabled: false })).toBe(true);
    expect(sector.evaluate(stock, { enabled: true })).toBe(true);
    expect(sector.evaluate(stock, { enabled: true, sectorCode: '27' })).toBe(true);
    expect(sector.evaluate(stock, { enabled: true, sectorCode: '33' })).toBe(false);

    const onlyPe = RADAR_FILTER_MAP.get('only_pe');
    expect(onlyPe.describe()).toBe('فقط دارای P/E');
    expect(onlyPe.evaluate(stock, { enabled: false })).toBe(true);
    expect(onlyPe.evaluate(stock, { enabled: true })).toBe(true);
    expect(onlyPe.evaluate({ ...stock, pe: null }, { enabled: true })).toBe(false);
  });

  it('creates drafts and defaults for all filters and exposes all sort options', () => {
    const defaults = createDefaultRadarFilters();
    expect(Object.keys(defaults).sort()).toEqual(RADAR_FILTERS.map((f) => f.id).sort());
    expect(createRadarDraft(null, settings).volume_surge.minPct).toBe(settings.volume_surge_pct);
    const draft = createRadarDraft({ pe_gap: { enabled: true, threshold: 12 } }, settings);
    expect(draft.pe_gap).toMatchObject({ enabled: true, threshold: 12 });
    expect(draft.change_pct.days).toBe(16);
    expect(RADAR_SORT_OPTIONS.length).toBeGreaterThan(5);
    expect(RADAR_SORT_OPTIONS.every((option) => option.label_fa && option.metric)).toBe(true);
  });
});
