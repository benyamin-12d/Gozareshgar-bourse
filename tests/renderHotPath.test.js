import { describe, expect, it } from 'vitest';
import { buildSectorLabelMap, sectorLabel } from '../src/ui/dataHelpers.js';
import { renderRadarView } from '../src/ui/radarView.js';
import { defaultSettings } from '../src/conditions/registry.js';

function makeState(overrides = {}) {
  return {
    view: 'radar',
    offline: false,
    stocks: [],
    radarBase: [],
    radarState: { filters: null, sort: null, visibleCount: 40 },
    radarSearch: { query: '', selectedInsCode: null },
    radarDraft: null,
    settings: defaultSettings(),
    watchlist: [],
    watchlistJob: null,
    sectorCache: new Map(),
    sectorRefresh: null,
    instrumentInfo: new Map(),
    marketLoading: false,
    marketError: null,
    sessionInfo: { tradeDate: 20261223, source: 'daily', isLive: false },
    marketIndex: null,
    tradingDates: [20261223],
    snapshotFetchedAt: '2026-12-23T06:30:00.000Z',
    derivedErrors: {},
    volumeMap: new Map(),
    closeMap: new Map(),
    close: null,
    ...overrides,
  };
}

describe('radar render hot path', () => {
  it('builds sector label map once per radar render and reuses it for all cards and search', () => {
    let valuesCalls = 0;
    const instrumentInfo = new Map();
    for (let index = 0; index < 20; index += 1) {
      instrumentInfo.set(String(index), {
        insCode: String(index),
        sectorCode: String(index % 3),
        sectorName: `صنعت ${index % 3}`,
      });
    }
    const trackedInfo = {
      get: (key) => instrumentInfo.get(key),
      values: () => {
        valuesCalls += 1;
        return instrumentInfo.values();
      },
    };
    const stocks = Array.from({ length: 20 }, (_, index) => ({
      insCode: String(index),
      symbol: `نماد${index}`,
      name: `نام ${index}`,
      sectorCode: String(index % 3),
      priceLast: 1000 + index,
      priceClose: 990,
      priceYesterday: 980,
      basisPrice: 1000 + index,
      changePct: 1,
      pe: 8,
      sectorPE: 9,
      peGap: -10,
      volume: 1_000_000,
      value: 1_000_000_000,
      volumeAvg: 900_000,
      volumeAvgDays: 20,
      volumeSurgePct: 11,
    }));
    const state = makeState({
      stocks,
      radarBase: stocks,
      radarSearch: { query: 'نماد', selectedInsCode: '5' },
      instrumentInfo: trackedInfo,
      sectorCache: new Map([['0', { sector_name: 'فلزات' }]]),
    });
    const html = renderRadarView(state);
    expect(valuesCalls).toBe(1);
    expect(html).toContain('صنعت 1');
    expect(html).toContain('گزارش سریع نماد5');
    expect(html).toContain('صنعت 2');
  });

  it('sectorLabel reuses a supplied map without rebuilding from state', () => {
    const state = makeState({
      sectorCache: new Map([['27', { sector_name: 'فلزات' }]]),
    });
    const labels = buildSectorLabelMap(state);
    state.sectorCache.set('27', { sector_name: 'تغییرکرده' });
    expect(sectorLabel(state, '27', labels)).toBe('فلزات');
    expect(sectorLabel(state, '27')).toBe('تغییرکرده');
    expect(sectorLabel(state, '')).toBe('صنعت نامشخص');
    expect(sectorLabel(state, '99', labels)).toBe('صنعت 99');
  });

  it('renders applied filter chips using the shared sector labels', () => {
    const state = makeState({
      sectorCache: new Map([['27', { sector_name: 'فلزات' }]]),
      radarBase: [
        {
          insCode: '1',
          symbol: 'فولاد',
          name: 'فولاد',
          sectorCode: '27',
          basisPrice: 5900,
          changePct: 2,
          pe: 8,
          peGap: -5,
          volume: 1000,
          value: 5_900_000,
          volumeAvg: 900,
          volumeAvgDays: 20,
          volumeSurgePct: 5,
        },
      ],
      radarState: {
        filters: { sector: { enabled: true, sectorCode: '27' } },
        sort: null,
        visibleCount: 40,
      },
    });
    const html = renderRadarView(state);
    expect(html).toContain('صنعت: فلزات');
    expect(html).toContain('۱ نتیجه');
  });
});
