import { describe, expect, it } from 'vitest';
import { computeChangeFromCloses } from '../src/domain/change.js';
import { computeNdayChange } from '../src/domain/metrics.js';
import { computeRadarChangePct } from '../src/conditions/registry.js';

describe('unified N-day change computation', () => {
  it('computes change from latest price and prior closes', () => {
    expect(computeChangeFromCloses(110, [100, 90], 1)).toBeCloseTo(10, 8);
    expect(computeChangeFromCloses(110, [100, 90], 2)).toBeCloseTo((110 / 90 - 1) * 100, 8);
  });

  it('returns null for insufficient history, zero close, zero latest or invalid days', () => {
    expect(computeChangeFromCloses(110, [100], 2)).toBeNull();
    expect(computeChangeFromCloses(110, null, 1)).toBeNull();
    expect(computeChangeFromCloses(110, [0], 1)).toBeNull();
    expect(computeChangeFromCloses(0, [100], 1)).toBeNull();
    expect(computeChangeFromCloses(110, [100], 0)).toBeNull();
    expect(computeChangeFromCloses(110, [100], 1.9)).toBeNull();
    expect(computeChangeFromCloses(110, [100], -1)).toBeNull();
  });

  it('daily and radar adapters agree on identical close series', () => {
    const closes = [122, 120, 118, 115, 110, 105];
    const priceHistory = closes.map((close, index) => ({
      date: 20261230 - index,
      close,
      last: close,
    }));
    const radarStock = { priceLast: closes[0], priceClose: closes[0], sessionCloses: closes.slice(1) };
    for (const days of [1, 2, 3, 5]) {
      const daily = computeNdayChange(priceHistory, days);
      const radar = computeRadarChangePct(radarStock, days);
      expect(daily).not.toBeNull();
      expect(radar).toBeCloseTo(daily, 10);
    }
  });

  it('falls back to last price when close is zero in daily history', () => {
    const history = [
      { date: 3, close: 0, last: 120 },
      { date: 2, close: 0, last: 100 },
    ];
    expect(computeNdayChange(history, 1)).toBeCloseTo(20, 8);
  });

  it('handles insufficient history consistently in both adapters', () => {
    const history = [{ date: 2, close: 120, last: 120 }];
    expect(computeNdayChange(history, 1)).toBeNull();
    expect(computeRadarChangePct({ priceLast: 120, sessionCloses: [] }, 1)).toBeNull();
  });
});
