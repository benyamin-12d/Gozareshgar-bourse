import { afterEach, describe, expect, it } from 'vitest';
import {
  formatCompact,
  formatDateTimeFa,
  formatDecimal,
  formatJalaliDate,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRial,
  formatSignedNumber,
  formatTradeDate,
  formatVolume,
  setFormatIntlFactoryForTests,
} from '../src/utils/format.js';

afterEach(() => {
  setFormatIntlFactoryForTests();
});

describe('Intl formatter cache', () => {
  it('reuses formatter instances for identical option keys and creates new ones for different options', () => {
    const counts = { number: 0, date: 0 };
    class CountingNumberFormat extends Intl.NumberFormat {
      constructor(locale, options) {
        super(locale, options);
        counts.number += 1;
      }
    }
    class CountingDateTimeFormat extends Intl.DateTimeFormat {
      constructor(locale, options) {
        super(locale, options);
        counts.date += 1;
      }
    }
    setFormatIntlFactoryForTests({
      NumberFormat: CountingNumberFormat,
      DateTimeFormat: CountingDateTimeFormat,
    });

    formatNumber(1000);
    formatNumber(2000);
    formatNumber(3000, { min: 0, max: 0 });
    expect(counts.number).toBe(1);

    formatNumber(1.5, { min: 1, max: 2 });
    expect(counts.number).toBe(2);
    formatPrice(1000);
    expect(counts.number).toBe(2);
    formatPrice(1000.25);
    expect(counts.number).toBe(3);
    formatDecimal(12.345, 1);
    expect(counts.number).toBe(4);
    formatPercent(12.345);
    expect(counts.number).toBe(5);
    formatPercent(-12.345);
    expect(counts.number).toBe(5);

    const date = new Date('2026-12-23T06:30:00.000Z');
    formatJalaliDate(date);
    formatJalaliDate(date);
    expect(counts.date).toBe(1);
    formatJalaliDate(date, { weekday: false });
    expect(counts.date).toBe(2);
    formatDateTimeFa(date);
    expect(counts.date).toBe(4);
    formatDateTimeFa(date);
    expect(counts.date).toBe(4);
    formatTradeDate(20261223);
    formatTradeDate(20261224);
    expect(counts.date).toBe(5);
  });

  it('preserves exact outputs including Persian digits and isolation marks', () => {
    const date = new Date('2026-12-23T06:30:00.000Z');
    const numberText = formatNumber(1234567);
    expect(numberText).toContain('۱');
    expect(numberText).toContain('۷');
    expect(numberText).not.toMatch(/[0-9]/);
    expect(formatNumber(1234567)).toBe(numberText);
    expect(formatPrice(1000)).toBe(formatNumber(1000));

    const signed = formatSignedNumber(1234.5, 1);
    expect(signed.startsWith('\u2066+')).toBe(true);
    expect(signed.endsWith('\u2069')).toBe(true);
    const percent = formatPercent(12.345);
    expect(percent.startsWith('\u2066+')).toBe(true);
    expect(percent.endsWith('٪\u2069')).toBe(true);
    expect(formatCompact(1_500_000_000)).toContain('میلیارد');
    expect(formatVolume(1_500_000_000)).toContain('سهم');
    expect(formatRial(1_500_000_000)).toContain('ریال');
    expect(formatRial(1000, { compact: false })).toContain('ریال');

    expect(formatJalaliDate(date, { weekday: true })).toContain('۱۴۰۵');
    expect(formatDateTimeFa(date)).toContain('۱۴۰۵');
    expect(formatTradeDate(20261223)).toBe('۱۴۰۵/۱۰/۰۲');
    expect(formatNumber(NaN)).toBe('—');
    expect(formatJalaliDate('invalid')).toBe('—');
    expect(formatTradeDate('bad')).toBe('—');
  });

  it('resets factory back to defaults', () => {
    setFormatIntlFactoryForTests();
    expect(formatNumber(10)).toMatch(/[۰-۹]/);
  });
});
