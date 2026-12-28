import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqliteAdapter } from './helpers/sqliteTestAdapter.js';
import { Repository } from '../src/db/repository.js';
import { MIGRATIONS } from '../src/db/migrations.js';

let dbs = [];

async function setup() {
  const db = new NodeSqliteAdapter();
  await db.init();
  const repo = new Repository(db);
  await repo.initializeDefaults();
  dbs.push(db);
  return { db, repo };
}

afterEach(async () => {
  for (const db of dbs) {
    try {
      await db.close();
    } catch {
      // ignore
    }
  }
  dbs = [];
});

describe('migration v4', () => {
  it('drops the legacy queue_history table after migrating its rows', async () => {
    const db = new NodeSqliteAdapter();
    dbs.push(db);
    await db.migrate(MIGRATIONS.filter((m) => m.version <= 2));
    await db.run(
      `INSERT INTO queue_history(ins_code, trade_date, side, volume, avg_price, observed_at)
       VALUES ('1', 20261220, 'buy', 500, 100, '2026-12-20T09:00:00.000Z')`,
    );
    const version = await db.migrate();
    expect(version).toBe(4);
    const tables = (await db.query("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
    expect(tables).not.toContain('queue_history');
    const rows = await db.query('SELECT * FROM queue_daily_history WHERE ins_code = ?', ['1']);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ buy_peak: 500, source: 'legacy' });
    expect(await db.migrate()).toBe(4);
  });

  it('migrates a fresh database straight to v4 and rolls back failures', async () => {
    const db = new NodeSqliteAdapter();
    dbs.push(db);
    expect(await db.migrate()).toBe(4);
    expect(Number((await db.query('PRAGMA user_version'))[0].user_version)).toBe(4);
    const broken = [
      ...MIGRATIONS,
      { version: 99, sql: 'CREATE TABLE partial_table(a INTEGER); INVALID SQL;' },
    ];
    await expect(db.migrate(broken)).rejects.toThrow();
    expect(Number((await db.query('PRAGMA user_version'))[0].user_version)).toBe(4);
    const tables = (await db.query("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
    expect(tables).not.toContain('partial_table');
  });
});

describe('Repository.pruneCaches', () => {
  it('deletes stale rows only for non-watchlist symbols and prunes old queue dates', async () => {
    const { db, repo } = await setup();
    const nowIso = '2026-12-23T12:00:00.000Z';
    const oldIso = '2026-11-01T12:00:00.000Z';
    const freshIso = '2026-12-20T12:00:00.000Z';

    await repo.setPriceHistoryCache('keep-old', [{ date: 1, close: 10 }]);
    await repo.setPriceHistoryCache('drop-old', [{ date: 1, close: 10 }]);
    await repo.setPriceHistoryCache('drop-new', [{ date: 1, close: 10 }]);
    await repo.setFlowCache('keep-old', 20261101, []);
    await repo.setFlowCache('drop-old', 20261101, []);
    await repo.setFlowCache('drop-new', 20261220, []);
    await repo.setInstrumentInfoCache('keep-old', { symbol: 'الف' });
    await repo.setInstrumentInfoCache('drop-old', { symbol: 'ب' });
    await repo.setInstrumentInfoCache('drop-new', { symbol: 'ج' });
    for (const table of ['price_history_cache', 'real_flow_cache', 'instrument_info_cache']) {
      await db.run(`UPDATE ${table} SET updated_at = ? WHERE ins_code = 'keep-old'`, [oldIso]);
      await db.run(`UPDATE ${table} SET updated_at = ? WHERE ins_code = 'drop-old'`, [oldIso]);
      await db.run(`UPDATE ${table} SET updated_at = ? WHERE ins_code = 'drop-new'`, [freshIso]);
    }
    await repo.setSectorCache({
      sectorCode: '27',
      sectorName: 'فلزات',
      sectorPe: 7,
      source: 'direct',
      updatedAt: oldIso,
    });
    await repo.upsertDailyVolumes([['keep-old', 20261101, 100, 10]], 120);

    for (let index = 0; index < 245; index += 1) {
      const date = 20260101 + index;
      await repo.saveQueueHistoricalDay({
        insCode: 'x',
        tradeDate: date,
        buyPeak: index,
        buyEpisodes: 1,
        fetchedAt: oldIso,
      });
      await db.run('UPDATE queue_daily_history SET fetched_at = ? WHERE ins_code = ? AND trade_date = ?', [
        oldIso,
        'x',
        date,
      ]);
    }

    const result = await repo.pruneCaches({
      keepCodes: ['keep-old'],
      nowIso,
      staleDays: 30,
      queueKeepDates: 240,
    });
    expect(result).toEqual({ priceHistory: 1, flowCache: 1, instrumentInfo: 1, queueRows: 5 });
    expect(await repo.getPriceHistoryCache('keep-old')).not.toBeNull();
    expect(await repo.getPriceHistoryCache('drop-old')).toBeNull();
    expect(await repo.getPriceHistoryCache('drop-new')).not.toBeNull();
    expect(await repo.getFlowCache('keep-old')).not.toBeNull();
    expect(await repo.getFlowCache('drop-old')).toBeNull();
    expect(await repo.getFlowCache('drop-new')).not.toBeNull();
    expect((await repo.getInstrumentInfoCache()).has('drop-old')).toBe(false);
    expect((await repo.getInstrumentInfoCache()).has('keep-old')).toBe(true);
    expect((await repo.getSectorCache()).has('27')).toBe(true);
    expect((await repo.getVolumeMap(120)).get('keep-old')).toBeTruthy();
    const remainingQueue = await db.query(
      'SELECT COUNT(*) AS c, MIN(trade_date) AS minDate FROM queue_daily_history',
    );
    expect(remainingQueue[0].c).toBe(240);
    expect(remainingQueue[0].minDate).toBe(20260101 + 5);
  });
});

describe('Repository.applyBackup', () => {
  const backup = {
    watchlist: [
      {
        symbol: 'فولاد',
        ins_code: '1',
        name: 'فولاد',
        buy_price: 5800,
        sale_price: 6350,
        note: 'از پشتیبان',
        pe_cond_dir: 'expensive',
        pe_cond_pct: 10,
      },
      {
        symbol: 'وبملت',
        ins_code: '2',
        name: 'بانک ملت',
        buy_price: null,
        sale_price: 1100,
        note: '',
        pe_cond_dir: null,
        pe_cond_pct: null,
      },
    ],
    settings: { near_buy_threshold_pct: 7, price_basis: 'close' },
    ruleToggles: { near_buy_above: false },
  };

  it('merges by symbol by default and keeps other rows, settings and toggles', async () => {
    const { repo } = await setup();
    await repo.saveWatchlistItem({ symbol: 'فولاد', ins_code: '1', buy_price: 5000, note: 'قدیمی' });
    await repo.saveWatchlistItem({ symbol: 'خودرو', ins_code: '3', buy_price: 3000 });
    await repo.setSetting('near_sale_threshold_pct', 12);
    await repo.setRuleToggle('near_sale_below', false);

    const now = new Date('2026-12-23T12:00:00.000Z');
    const applied = await repo.applyBackup({ ...backup, replaceWatchlist: false, now });
    expect(applied).toEqual({ watchlist: 2, settings: 2, ruleToggles: 1 });
    const rows = await repo.getWatchlist();
    expect(rows.map((row) => row.symbol)).toEqual(['فولاد', 'خودرو', 'وبملت']);
    const ford = rows.find((row) => row.symbol === 'فولاد');
    expect(ford).toMatchObject({
      buy_price: 5800,
      sale_price: 6350,
      note: 'از پشتیبان',
      pe_cond_dir: 'expensive',
      pe_cond_pct: 10,
    });
    expect(rows.find((row) => row.symbol === 'خودرو')).toMatchObject({ buy_price: 3000 });
    const settings = await repo.getSettings();
    expect(settings.near_buy_threshold_pct).toBe(7);
    expect(settings.price_basis).toBe('close');
    expect(settings.near_sale_threshold_pct).toBe(12);
    expect((await repo.getRuleToggles()).near_buy_above).toBe(false);
    expect((await repo.getRuleToggles()).near_sale_below).toBe(false);
  });

  it('replaces the watchlist when requested and rolls back atomically on failure', async () => {
    const { repo } = await setup();
    await repo.saveWatchlistItem({ symbol: 'قدیمی', ins_code: '9', buy_price: 100 });
    await repo.saveWatchlistItem({ symbol: 'فولاد', ins_code: '1', buy_price: 5000 });
    const now = new Date('2026-12-23T12:00:00.000Z');
    await repo.applyBackup({ ...backup, replaceWatchlist: true, now });
    const rows = await repo.getWatchlist();
    expect(rows.map((row) => row.symbol)).toEqual(['فولاد', 'وبملت']);
    expect(rows.find((row) => row.symbol === 'فولاد')).toMatchObject({ buy_price: 5800, note: 'از پشتیبان' });

    // Duplicate symbols inside replace batch violate UNIQUE -> rollback everything.
    await expect(
      repo.applyBackup({
        watchlist: [
          { symbol: 'تکراری', buy_price: 1 },
          { symbol: 'تکراری', buy_price: 2 },
        ],
        settings: { near_buy_threshold_pct: 99 },
        replaceWatchlist: true,
      }),
    ).rejects.toThrow();
    const afterFailure = await repo.getWatchlist();
    expect(afterFailure.map((row) => row.symbol)).toEqual(['فولاد', 'وبملت']);
    expect((await repo.getSettings()).near_buy_threshold_pct).not.toBe(99);
  });
});
