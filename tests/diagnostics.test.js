import { describe, expect, it } from 'vitest';
import { buildDiagnosticsSummary, collectSwStatus, formatDiagnosticsText } from '../src/app/diagnostics.js';

describe('diagnostics summary', () => {
  it('collects service worker status and cache version from runtime objects', async () => {
    const navigatorRef = {
      serviceWorker: {
        controller: {},
        getRegistration: async () => ({
          active: {},
          waiting: null,
          installing: null,
        }),
      },
    };
    const cachesRef = { keys: async () => ['other', 'bourse-pwa-abc123def456'] };
    const status = await collectSwStatus({ navigatorRef, cachesRef });
    expect(status).toMatchObject({
      supported: true,
      active: true,
      waiting: false,
      controller: true,
      cacheVersion: 'abc123def456',
    });

    const unsupported = await collectSwStatus({ navigatorRef: {}, cachesRef: null });
    expect(unsupported).toMatchObject({ supported: false, active: false, cacheVersion: null });

    const failing = await collectSwStatus({
      navigatorRef: {
        serviceWorker: {
          getRegistration: async () => {
            throw new Error('denied');
          },
        },
      },
      cachesRef: {
        keys: async () => {
          throw new Error('denied');
        },
      },
    });
    expect(failing).toMatchObject({ supported: true, active: false, cacheNames: [] });
  });

  it('builds readable Persian rows and copyable text without secrets', () => {
    const state = {
      storage: 'opfs',
      sqliteVersion: '3.45.0',
      snapshotFetchedAt: '2026-12-23T06:30:00.000Z',
      catalogMeta: { scannedAt: '2026-12-23T06:31:00.000Z' },
      volumeMeta: { builtAt: '2026-12-23T06:32:00.000Z' },
      tradingDatesUpdatedAt: '2026-12-23T06:30:00.000Z',
      watchlist: [{ symbol: 'فولاد' }, { symbol: 'وبملت' }],
      instrumentCatalog: new Map([
        ['1', { symbol: 'فولاد' }],
        ['2', { symbol: 'کاوان', halted: true }],
      ]),
      stocks: [{ halted: false }, { halted: true }],
      sessionInfo: {
        source: 'daily',
        tradeDate: 20261223,
        isLive: false,
        isStale: false,
        closingInfo: null,
      },
      derivedErrors: { watchlist: null, sectors: null, volumes: null },
      lastInternalError: null,
      marketError: null,
    };
    const summary = buildDiagnosticsSummary({
      state,
      appVersion: '1.2.3',
      now: new Date('2026-12-23T07:00:00.000Z'),
      repoDiagnostics: {
        schemaVersion: 4,
        sizeBytes: 8192,
        tables: { queue_daily_history: 12, daily_volume: 340 },
      },
      sw: { supported: true, active: true, waiting: false, controller: true, cacheVersion: 'abc123' },
    });
    expect(summary).toMatchObject({
      appVersion: '1.2.3',
      schemaVersion: 4,
      sqliteVersion: '3.45.0',
      storage: 'opfs',
      dbSizeBytes: 8192,
      queueRows: 12,
      dailyVolumeRows: 340,
      watchlistCount: 2,
      catalogCount: 2,
      haltedCount: 1,
      generatedAt: '2026-12-23T07:00:00.000Z',
    });
    const labels = summary.rows.map((row) => row.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        'نسخهٔ برنامه',
        'طرح پایگاه داده',
        'نسخهٔ SQLite',
        'حافظهٔ محلی',
        'Service Worker',
        'نسخهٔ کش برنامه',
        'منبع جلسه',
        'تاریخ جلسه',
        'واچ‌لیست / کاتالوگ',
        'ردیف‌های صف / حجم روزانه',
      ]),
    );
    expect(summary.rows.find((row) => row.label === 'Service Worker').value).toContain('فعال');
    expect(summary.rows.find((row) => row.label === 'حافظهٔ محلی').value).toContain('۸ KB');

    const text = formatDiagnosticsText(summary);
    expect(text).toContain('تشخیص گزارش‌گر بورس');
    expect(text).toContain('نسخهٔ برنامه: 1.2.3');
    expect(text).toContain('طرح پایگاه داده: v4');
    expect(text).toContain('نسخهٔ کش برنامه: abc123');
    expect(text).not.toMatch(/token|password|secret/i);
    expect(formatDiagnosticsText(null)).toBe('');
  });
});
