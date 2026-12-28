import { describe, expect, it } from 'vitest';
import { detectIOS } from '../src/app/platform.js';
import { renderManageView } from '../src/ui/manageView.js';

describe('detectIOS', () => {
  it('برای User-Agent آیفون true برمی‌گرداند', () => {
    const nav = {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
    };
    expect(detectIOS(nav)).toBe(true);
  });

  it('برای User-Agent آیپد true برمی‌گرداند', () => {
    const nav = {
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      platform: 'iPad',
      maxTouchPoints: 5,
    };
    expect(detectIOS(nav)).toBe(true);
  });

  it('برای MacIntel با maxTouchPoints بیشتر از ۱ true برمی‌گرداند', () => {
    expect(
      detectIOS({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe(true);
  });

  it('برای دسکتاپ کروم و MacIntel بدون لمس false برمی‌گرداند', () => {
    expect(
      detectIOS({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
      }),
    ).toBe(false);
    expect(
      detectIOS({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe(false);
  });

  it('برای navigator ناموجود یا undefined مقدار false برمی‌گرداند', () => {
    expect(detectIOS(undefined)).toBe(false);
    expect(detectIOS(null)).toBe(false);
    expect(detectIOS({})).toBe(false);
  });
});

describe('renderManageView و یادداشت iOS', () => {
  const baseState = (overrides = {}) => ({
    watchlist: [],
    storage: 'opfs',
    ...overrides,
  });

  it('وقتی isIOS برابر true است یادداشت حافظهٔ iOS را نمایش می‌دهد', () => {
    const html = renderManageView(baseState({ isIOS: true }));
    expect(html).toContain('ios-note');
    expect(html).toContain('در iPhone و iPad');
  });

  it('وقتی isIOS برابر false است یادداشت iOS را نمایش نمی‌دهد', () => {
    const html = renderManageView(baseState({ isIOS: false }));
    expect(html).not.toContain('ios-note');
    expect(html).not.toContain('در iPhone و iPad');
  });

  it('وقتی isIOS تعریف نشده است یادداشت iOS را نمایش نمی‌دهد', () => {
    const html = renderManageView(baseState());
    expect(html).not.toContain('ios-note');
    expect(html).not.toContain('در iPhone و iPad');
  });
});
