import { describe, expect, it } from 'vitest';
import { assessDailyCompleteness } from '../src/domain/session.js';

function codeStock(code, overrides = {}) {
  return {
    insCode: String(code),
    symbol: `نماد${code}`,
    name: `شرکت ${code}`,
    halted: false,
    ...overrides,
  };
}

function stocksRange(from, count) {
  return Array.from({ length: count }, (_, index) => codeStock(from + index));
}

function baseRange(from, count, overrides = {}) {
  return Array.from({ length: count }, (_, index) => codeStock(from + index, overrides));
}

describe('اعتبارسنجی کامل‌بودن فایل رسمی روزانه', () => {
  it('فایل ناقص ۳۶۹ نمادی در برابر ۷۷۴ نماد عادی را رد می‌کند', () => {
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(1, 369),
      baseStocks: baseRange(1, 774),
      catalogActiveCount: 774,
    });
    expect(assessment.complete).toBe(false);
    expect(assessment.reason).toBe('coverage_low');
    expect(assessment.matchedCount).toBe(369);
    expect(assessment.expectedCount).toBe(774);
    expect(assessment.coverage).toBeCloseTo(369 / 774, 3);
  });

  it('فایل ۵۸۰ نمادی در برابر ۷۷۴ نماد متادیتا را کامل می‌پذیرد', () => {
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(1, 580),
      baseStocks: baseRange(1, 774),
      catalogActiveCount: 774,
    });
    expect(assessment.complete).toBe(true);
    expect(assessment.reason).toBeNull();
  });

  it('با وجود جلسهٔ کامل قبلی، افت شدید پوشش را رد می‌کند', () => {
    const previous = assessDailyCompleteness({
      stocks: stocksRange(1, 400),
      baseStocks: baseRange(1, 580),
      previousCompleteCount: 580,
    });
    expect(previous.complete).toBe(false);
    expect(previous.expectedCount).toBe(580);
    expect(previous.requiredRatio).toBeCloseTo(0.75, 2);

    const current = assessDailyCompleteness({
      stocks: stocksRange(1, 560),
      baseStocks: baseRange(1, 580),
      previousCompleteCount: 580,
    });
    expect(current.complete).toBe(true);
  });

  it('نمادهای متوقف را از مبنای انتظار کنار می‌گذارد', () => {
    const base = baseRange(1, 100);
    for (let index = 0; index < 40; index += 1) base[index].halted = true;
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(41, 60),
      baseStocks: base,
      previousCompleteCount: 60,
    });
    expect(assessment.complete).toBe(true);
    expect(assessment.expectedCount).toBe(60);
    expect(assessment.matchedCount).toBe(60);
  });

  it('حتی با پوشش کافی کل بازار، نبود نماد غیرمتوقف واچ‌لیست را رد می‌کند', () => {
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(1, 90),
      baseStocks: baseRange(1, 100),
      watchlistCodes: ['999', '5'],
    });
    expect(assessment.complete).toBe(false);
    expect(assessment.reason).toBe('watchlist_missing');
    expect(assessment.missingWatchlist).toEqual(['999']);
  });

  it('نماد واچ‌لیست اگر در haltedCodes باشد غایب بودنش ایرادی ندارد', () => {
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(1, 90),
      baseStocks: baseRange(1, 100),
      watchlistCodes: ['999'],
      haltedCodes: ['999'],
    });
    expect(assessment.complete).toBe(true);
    expect(assessment.missingWatchlist).toEqual([]);
  });

  it('داده‌های کوچک تستی را فقط با قاعدهٔ واچ‌لیست می‌سنجد', () => {
    const assessment = assessDailyCompleteness({
      stocks: stocksRange(1, 2),
      baseStocks: baseRange(1, 3),
    });
    expect(assessment.complete).toBe(true);
  });
});
