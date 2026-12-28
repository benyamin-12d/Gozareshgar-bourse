import { describe, expect, it } from 'vitest';
import { rankVolumeHistoryDates } from '../src/domain/volumeHistory.js';

const tradingDates = [
  20261227, 20261226, 20261222, 20261221, 20261220, 20261219, 20261218, 20261217,
];

describe('برنامهٔ دریافت تاریخچهٔ حجم و قیمت پایانی', () => {
  it('روزهای قبل از جلسهٔ مرجع را نزولی و یکتا مرتب می‌کند', () => {
    const plan = rankVolumeHistoryDates({
      tradingDates: [...tradingDates, 20261221, 20261227, 20261228],
      refDate: 20261227,
      targetDays: 5,
    });
    expect(plan.refDate).toBe(20261227);
    expect(plan.orderedDates).toEqual([
      20261226, 20261222, 20261221, 20261220, 20261219, 20261218, 20261217,
    ]);
    expect(plan.windowDates).toEqual([20261226, 20261222, 20261221, 20261220, 20261219]);
  });

  it('فقط روزهای جاماندهٔ پنجره را برای دانلود انتخاب می‌کند', () => {
    const plan = rankVolumeHistoryDates({
      tradingDates,
      refDate: 20261227,
      targetDays: 5,
      storedDates: [20261226, 20261221, 20261220],
    });
    expect(plan.missingWindowDates).toEqual([20261222, 20261219]);
    expect(plan.storedCount).toBe(3);
    expect(plan.replacementDates).toEqual([20261218, 20261217]);
  });

  it('روزهای ذخیره‌شدهٔ قدیمی‌تر دوباره به‌عنوان جایگزین پیشنهاد نمی‌شوند', () => {
    const plan = rankVolumeHistoryDates({
      tradingDates,
      refDate: 20261227,
      targetDays: 4,
      storedDates: [20261226, 20261221, 20261220, 20261218],
    });
    expect(plan.windowDates).toEqual([20261226, 20261222, 20261221, 20261220]);
    expect(plan.missingWindowDates).toEqual([20261222]);
    expect(plan.storedCount).toBe(4);
    expect(plan.replacementDates).toEqual([20261219, 20261217]);
  });

  it('وقتی کل پنجره ذخیره شده باشد هیچ دانلودی لازم نیست', () => {
    const plan = rankVolumeHistoryDates({
      tradingDates,
      refDate: 20261227,
      targetDays: 5,
      storedDates: [20261226, 20261222, 20261221, 20261220, 20261219],
    });
    expect(plan.missingWindowDates).toEqual([]);
    expect(plan.storedCount).toBe(5);
  });

  it('روزهای بعد از تاریخ مرجع را نادیده می‌گیرد', () => {
    const plan = rankVolumeHistoryDates({
      tradingDates: [20261228, 20261227, 20261226],
      refDate: 20261227,
      targetDays: 2,
    });
    expect(plan.orderedDates).toEqual([20261226]);
    expect(plan.missingWindowDates).toEqual([20261226]);
  });
});
