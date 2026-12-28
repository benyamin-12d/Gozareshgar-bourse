import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  parseBackupFile,
  serializeBackup,
  summarizeBackupRestore,
  validateBackup,
} from '../src/domain/backup.js';
import { RULES } from '../src/conditions/registry.js';

function sampleBackup(overrides = {}) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-12-23T06:30:00.000Z',
    watchlist: [
      {
        symbol: ' فولاد ',
        ins_code: '1',
        name: 'فولاد',
        buy_price: 5800,
        sale_price: 6350,
        note: 'یادداشت',
        pe_cond_dir: 'expensive',
        pe_cond_pct: 10,
      },
      { symbol: 'وبملت', buy_price: null, sale_price: 1100, note: '' },
    ],
    settings: { near_buy_threshold_pct: 7, price_basis: 'close', unknown_key: 5 },
    ruleToggles: { near_buy_above: false, unknown_rule: true },
    ...overrides,
  };
}

describe('serializeBackup', () => {
  it('produces a stable system-generated backup without internal ids or timestamps per row', () => {
    const backup = serializeBackup({
      watchlist: [
        {
          id: 5,
          symbol: ' فولاد ',
          ins_code: '1',
          name: 'فولاد',
          buy_price: 5800,
          sale_price: 6350,
          note: 'x',
          pe_cond_dir: 'cheaper',
          pe_cond_pct: 12,
          created_at: 'old',
          updated_at: 'old',
        },
        { id: 6, symbol: '', buy_price: 1 },
      ],
      settings: { near_buy_threshold_pct: 8, bogus: 1 },
      ruleToggles: { near_buy_above: false, bogus: false },
      now: new Date('2026-12-23T06:30:00.000Z'),
    });
    expect(backup).toMatchObject({
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: '2026-12-23T06:30:00.000Z',
      watchlist: [
        {
          symbol: 'فولاد',
          ins_code: '1',
          name: 'فولاد',
          buy_price: 5800,
          sale_price: 6350,
          note: 'x',
          pe_cond_dir: 'cheaper',
          pe_cond_pct: 12,
        },
      ],
      ruleToggles: { near_buy_above: false },
    });
    expect(backup.watchlist[0]).not.toHaveProperty('id');
    expect(backup.watchlist[0]).not.toHaveProperty('created_at');
    expect(backup.settings.near_buy_threshold_pct).toBe(8);
    expect(backup.settings).not.toHaveProperty('bogus');
    expect(backup.settings).not.toHaveProperty('near_sale_threshold_pct');
  });
});

describe('validateBackup / parseBackupFile', () => {
  it('accepts valid backups, normalizes symbols and filters unknown keys', () => {
    const result = validateBackup(sampleBackup());
    expect(result.ok).toBe(true);
    expect(result.value.watchlist[0]).toMatchObject({
      symbol: 'فولاد',
      pe_cond_dir: 'expensive',
      pe_cond_pct: 10,
    });
    expect(result.value.watchlist[1]).toMatchObject({ symbol: 'وبملت', buy_price: null, sale_price: 1100 });
    expect(result.value.settings).toEqual({ near_buy_threshold_pct: 7, price_basis: 'close' });
    expect(result.value.ruleToggles).toEqual({ near_buy_above: false });
    expect(parseBackupFile(JSON.stringify(sampleBackup())).ok).toBe(true);
  });

  it('rejects malformed inputs, wrong format/version, out-of-bounds settings and invalid rows', () => {
    expect(parseBackupFile('{bad json').ok).toBe(false);
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup([]).ok).toBe(false);
    expect(validateBackup(sampleBackup({ format: 'other' })).message).toContain('format');
    expect(validateBackup(sampleBackup({ version: 2 })).message).toContain('نسخه');
    expect(validateBackup(sampleBackup({ watchlist: 'not-array' })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ watchlist: [{ symbol: 'فولاد', buy_price: -5 }] })).ok).toBe(false);
    expect(
      validateBackup(
        sampleBackup({ watchlist: [{ symbol: 'فولاد', pe_cond_dir: 'cheaper', pe_cond_pct: 0 }] }),
      ).ok,
    ).toBe(false);
    expect(validateBackup(sampleBackup({ watchlist: [{ symbol: '' }] })).ok).toBe(false);
    const badSetting = validateBackup(sampleBackup({ settings: { near_sale_threshold_pct: 999 } }));
    expect(badSetting.ok).toBe(false);
    expect(badSetting.message).toContain('آستانهٔ نزدیک شدن به قیمت هدف فروش');
    expect(validateBackup(sampleBackup({ settings: null })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ settings: [] })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ ruleToggles: null })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ ruleToggles: { near_buy_above: 'no' } })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ ruleToggles: { near_buy_above: 0 } })).ok).toBe(false);
    expect(validateBackup(sampleBackup({ ruleToggles: {} })).ok).toBe(true);
    expect(
      validateBackup(sampleBackup({ settings: undefined, ruleToggles: undefined, watchlist: [] })).ok,
    ).toBe(true);
  });

  it('keeps default watchlist completeness for unknown rule ids while validating known ids', () => {
    const result = validateBackup(
      sampleBackup({ ruleToggles: { unknown_rule: true, near_buy_above: true } }),
    );
    expect(result.ok).toBe(true);
    expect(result.value.ruleToggles).toEqual({ near_buy_above: true });
    expect(RULES.length).toBeGreaterThan(5);
  });
});

describe('summarizeBackupRestore', () => {
  const backup = validateBackup(sampleBackup()).value;
  const existing = [
    { symbol: 'فولاد', buy_price: 5000 },
    { symbol: 'خودرو', buy_price: 3000 },
  ];

  it('computes merge preview counts (default)', () => {
    expect(summarizeBackupRestore({ existingWatchlist: existing, backup, replaceWatchlist: false })).toEqual({
      watchlistIncoming: 2,
      add: 1,
      update: 1,
      remove: 0,
      keepExisting: 1,
      settingsCount: 2,
      rulesCount: 1,
    });
  });

  it('computes replace preview counts', () => {
    expect(summarizeBackupRestore({ existingWatchlist: existing, backup, replaceWatchlist: true })).toEqual({
      watchlistIncoming: 2,
      add: 1,
      update: 1,
      remove: 1,
      keepExisting: 0,
      settingsCount: 2,
      rulesCount: 1,
    });
  });

  it('handles empty existing or backup safely', () => {
    expect(summarizeBackupRestore({ existingWatchlist: [], backup: { watchlist: [] } })).toMatchObject({
      add: 0,
      update: 0,
      remove: 0,
      keepExisting: 0,
    });
  });
});
