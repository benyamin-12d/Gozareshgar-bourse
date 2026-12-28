import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NodeSqliteAdapter } from './helpers/sqliteTestAdapter.js';
import { MIGRATIONS } from '../src/db/migrations.js';
import { Repository } from '../src/db/repository.js';
import { RULES, defaultSettings } from '../src/conditions/registry.js';
import { UPSERT_DAILY_VOLUME_CHUNK_SIZE, buildUpsertDailyVolumesStatements } from '../src/db/sql.js';

async function createRepo() {
  const db = new NodeSqliteAdapter();
  await db.init();
  const repo = new Repository(db);
  await repo.initializeDefaults();
  return { db, repo };
}

describe('migrations with node:sqlite', () => {
  let db;
  beforeEach(() => {
    db = new NodeSqliteAdapter();
  });
  afterEach(async () => {
    await db.close();
  });

  it('runs v0→v1→v2→v3→v4 and is idempotent', async () => {
    const first = await db.migrate();
    expect(first).toBe(4);
    const version = await db.query('PRAGMA user_version');
    expect(Number(version[0].user_version)).toBe(4);
    const tables = (await db.query("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
    for (const table of [
      'watchlist',
      'settings',
      'rule_toggles',
      'daily_volume',
      'queue_daily_history',
      'snapshot_cache',
    ]) {
      expect(tables).toContain(table);
    }
    expect(tables).not.toContain('queue_history');
    const columns = (await db.query('PRAGMA table_info(daily_volume)')).map((r) => r.name);
    expect(columns).toContain('close');
    expect(await db.migrate()).toBe(4);
  });

  it('rolls back a failing migration and keeps user_version unchanged', async () => {
    await db.migrate(MIGRATIONS.filter((m) => m.version <= 2));
    expect(Number((await db.query('PRAGMA user_version'))[0].user_version)).toBe(2);
    const broken = [
      ...MIGRATIONS,
      {
        version: 99,
        sql: 'CREATE TABLE partial_table(a INTEGER); THIS IS NOT VALID SQL;',
      },
    ];
    await expect(db.migrate(broken)).rejects.toThrow();
    expect(Number((await db.query('PRAGMA user_version'))[0].user_version)).toBe(4);
    const tables = (await db.query("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
    expect(tables).not.toContain('partial_table');
  });

  it('migrates legacy queue_history rows into queue_daily_history', async () => {
    await db.migrate(MIGRATIONS.filter((m) => m.version <= 2));
    await db.run(
      `INSERT INTO queue_history(ins_code, trade_date, side, volume, avg_price, observed_at)
       VALUES ('1', 20261220, 'buy', 500, 100, '2026-12-20T09:00:00.000Z')`,
    );
    await db.migrate();
    const rows = await db.query('SELECT * FROM queue_daily_history');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ins_code: '1',
      trade_date: 20261220,
      buy_peak: 500,
      sell_peak: 0,
      buy_episodes: 1,
      sell_episodes: 0,
      source: 'legacy',
    });
  });
});

describe('Repository with node:sqlite', () => {
  let db;
  let repo;
  beforeEach(async () => {
    ({ db, repo } = await createRepo());
  });
  afterEach(async () => {
    await db.close();
  });

  it('initializes settings defaults, persists valid values and normalizes corrupted values', async () => {
    const settings = await repo.getSettings();
    expect(settings).toEqual(defaultSettings());
    await repo.setSetting('near_sale_threshold_pct', 25);
    await repo.setSetting('price_basis', 'close');
    await repo.setSetting('near_buy_threshold_pct', 99999);
    await repo.setSetting('refresh_seconds', 'not-a-number');
    const reloaded = await repo.getSettings();
    expect(reloaded.near_sale_threshold_pct).toBe(25);
    expect(reloaded.price_basis).toBe('close');
    expect(reloaded.near_buy_threshold_pct).toBe(defaultSettings().near_buy_threshold_pct);
    expect(reloaded.refresh_seconds).toBe(defaultSettings().refresh_seconds);
  });

  it('persists rule toggles and ignores unknown rule ids', async () => {
    const toggles = await repo.getRuleToggles();
    expect(Object.keys(toggles).sort()).toEqual(RULES.map((r) => r.id).sort());
    await repo.setRuleToggle('near_sale_below', false);
    await repo.setRuleToggle('unknown_rule', false);
    const reloaded = await repo.getRuleToggles();
    expect(reloaded.near_sale_below).toBe(false);
    expect(reloaded.near_buy_above).toBe(true);
    expect(reloaded).not.toHaveProperty('unknown_rule');
  });

  it('supports watchlist CRUD with case-insensitive unique symbols', async () => {
    const created = await repo.saveWatchlistItem({
      symbol: 'فولاد',
      ins_code: '46348559193224090',
      name: 'فولاد مبارکه',
      buy_price: 5000,
      sale_price: 6000,
      note: 'یادداشت',
      pe_cond_dir: 'cheaper',
      pe_cond_pct: 10,
    });
    expect(created).toMatchObject({
      symbol: 'فولاد',
      buy_price: 5000,
      sale_price: 6000,
      pe_cond_dir: 'cheaper',
      pe_cond_pct: 10,
    });
    await expect(repo.saveWatchlistItem({ symbol: 'فولاد' })).rejects.toThrow();
    const bySymbol = await repo.getWatchlistRowBySymbol('فولاد');
    expect(bySymbol.id).toBe(created.id);
    const updated = await repo.saveWatchlistItem({
      ...created,
      buy_price: null,
      sale_price: 6500,
      pe_cond_dir: 'expensive',
      pe_cond_pct: 15,
      note: 'ویرایش',
    });
    expect(updated.buy_price).toBeNull();
    expect(updated.sale_price).toBe(6500);
    await repo.updateWatchlistIdentity(created.id, { insCode: '9', name: 'نام جدید' });
    const identity = await repo.getWatchlistRowById(created.id);
    expect(identity.ins_code).toBe('9');
    expect(identity.name).toBe('نام جدید');
    const all = await repo.getWatchlist();
    expect(all).toHaveLength(1);
    await repo.deleteWatchlistItem(created.id);
    expect(await repo.getWatchlist()).toHaveLength(0);
  });

  it('stores and reloads snapshots, sector cache, instrument info, price history and flow cache', async () => {
    const savedAt = await repo.setSnapshot('market_index', { value: 123 });
    const snapshot = await repo.getSnapshot('market_index');
    expect(snapshot).toEqual({ data: { value: 123 }, updatedAt: savedAt });
    expect(await repo.getSnapshot('missing')).toEqual({ data: null, updatedAt: null });

    await repo.setSectorCache({
      sectorCode: '27',
      sectorName: 'فلزات',
      sectorPe: 12.5,
      source: 'direct',
      updatedAt: '2026-12-21T08:00:00.000Z',
    });
    const sectors = await repo.getSectorCache();
    expect(sectors.get('27')).toMatchObject({ sector_name: 'فلزات', sector_pe: 12.5, source: 'direct' });

    await repo.setInstrumentInfoCache('1', { insCode: '1', sectorPE: 10, updatedAt: 'x' });
    await repo.setInstrumentInfoCache('2', { insCode: '2', sectorPE: 20 });
    const infos = await repo.getInstrumentInfoCache();
    expect(infos.get('1')).toMatchObject({ sectorPE: 10, updatedAt: expect.any(String) });
    expect(infos.size).toBe(2);

    await repo.setPriceHistoryCache('1', [{ date: 20261221, close: 100 }]);
    const price = await repo.getPriceHistoryCache('1');
    expect(price.rows).toEqual([{ date: 20261221, close: 100 }]);
    expect((await repo.getAllPriceHistoryCache()).get('1').rows).toHaveLength(1);
    expect(await repo.getPriceHistoryCache('missing')).toBeNull();

    await repo.setFlowCache('1', 20261221, [{ date: 20261221, buyIndividualValue: 10 }]);
    const flow = await repo.getFlowCache('1');
    expect(flow.tradeDate).toBe(20261221);
    expect(flow.records).toEqual([{ date: 20261221, buyIndividualValue: 10 }]);
    expect(flow.fetchedAt).toBeTruthy();
    expect((await repo.getAllFlowCache()).get('1').records).toHaveLength(1);
    expect(await repo.getFlowCache('missing')).toBeNull();
  });

  it('computes volume map excluding zero-volume days and close map', async () => {
    await repo.upsertDailyVolumes(
      [
        ['1', 20261218, 1000, 100],
        ['1', 20261219, 0, 105],
        ['1', 20261220, 3000, 110],
        ['1', 20261221, 2000, 111],
        ['2', 20261219, 0, 50],
        ['2', 20261221, 500, 52],
      ],
      120,
    );
    const map = await repo.getVolumeMap(3);
    expect(map.get('1')).toEqual({ avgVolume: 2500, days: 2 });
    expect(map.get('2')).toEqual({ avgVolume: 500, days: 1 });
    expect(await repo.getDailyVolumeCount()).toBe(6);
    expect(await repo.getDailyCloseCount()).toBe(6);
    expect(await repo.getDailyVolumeDates()).toEqual([20261221, 20261220, 20261219, 20261218]);
    const closes = await repo.getDailyCloseMap();
    expect([...closes.get('1').entries()]).toEqual([
      [20261221, 111],
      [20261220, 110],
      [20261219, 105],
      [20261218, 100],
    ]);
  });

  it('chunks large upsertDailyVolumes and prunes old dates', async () => {
    const entries = [];
    const count = UPSERT_DAILY_VOLUME_CHUNK_SIZE + 25;
    for (let i = 0; i < count; i += 1) {
      entries.push([`code-${i}`, 20261221, i + 1, 10 + i]);
    }
    const statements = buildUpsertDailyVolumesStatements(entries, 3);
    expect(statements).toHaveLength(3);
    expect(statements[0].params).toHaveLength(UPSERT_DAILY_VOLUME_CHUNK_SIZE * 4);
    await repo.upsertDailyVolumes(entries, 3);
    expect((await db.query('SELECT COUNT(*) c FROM daily_volume'))[0].c).toBe(count);

    await repo.upsertDailyVolumes([['only', 20261222, 10, 10]], 3);
    const dates = await repo.getDailyVolumeDates();
    expect(dates).toEqual([20261222, 20261221]);
  });

  it('merges live queue peaks with MAX and overwrites historical days', async () => {
    await repo.saveQueueLivePeak({ insCode: '1', tradeDate: 20261221, side: 'buy', volume: 500 });
    await repo.saveQueueLivePeak({ insCode: '1', tradeDate: 20261221, side: 'buy', volume: 300 });
    let rows = await db.query('SELECT * FROM queue_daily_history WHERE ins_code = ? AND trade_date = ?', [
      '1',
      20261221,
    ]);
    expect(rows[0]).toMatchObject({ buy_peak: 500, sell_peak: 0, source: 'live', buy_episodes: 1 });

    await repo.saveQueueLivePeak({ insCode: '1', tradeDate: 20261221, side: 'sell', volume: 800 });
    rows = await db.query('SELECT * FROM queue_daily_history WHERE ins_code = ? AND trade_date = ?', [
      '1',
      20261221,
    ]);
    expect(rows[0]).toMatchObject({ buy_peak: 500, sell_peak: 800, sell_episodes: 1, source: 'live' });

    await repo.saveQueueHistoricalDay({
      insCode: '1',
      tradeDate: 20261220,
      buyPeak: 400,
      buyEpisodes: 2,
      fetchedAt: '2026-12-20T10:00:00.000Z',
    });
    await repo.saveQueueHistoricalDay({
      insCode: '1',
      tradeDate: 20261221,
      buyPeak: 900,
      sellPeak: 50,
      buyEpisodes: 1,
      sellEpisodes: 3,
      fetchedAt: '2026-12-21T10:00:00.000Z',
    });
    const historical = await db.query(
      'SELECT * FROM queue_daily_history WHERE ins_code = ? AND trade_date = ?',
      ['1', 20261221],
    );
    expect(historical[0]).toMatchObject({
      buy_peak: 900,
      sell_peak: 50,
      buy_episodes: 1,
      sell_episodes: 3,
      source: 'historical',
    });

    const cached = await repo.getQueueCachedDates('1', 20261220, 20261222);
    expect([...cached].sort()).toEqual([20261220, 20261221]);
    const stats = await repo.getQueueStats('1', 'buy', 20261222, 20261220);
    expect(stats).toEqual({ avgVolume: 650, count: 2, days: 2 });
    const sellStats = await repo.getQueueStats('1', 'sell', 20261222, 20261220);
    expect(sellStats).toEqual({ avgVolume: 50, count: 1, days: 1 });
    expect(await repo.getQueueStats('1', 'buy', 20261219, 20261218)).toEqual({
      avgVolume: 0,
      count: 0,
      days: 0,
    });
  });

  it('reports diagnostics table counts, schema version and database size', async () => {
    const empty = await repo.getDiagnostics();
    expect(empty.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
    expect(empty.tables).toMatchObject({
      watchlist: 0,
      settings: Object.keys(defaultSettings()).length,
      rule_toggles: RULES.length,
      daily_volume: 0,
      queue_daily_history: 0,
    });
    expect(empty.sizeBytes).toBeGreaterThan(0);
    await repo.saveWatchlistItem({ symbol: 'فولاد', ins_code: '1' });
    await repo.saveQueueLivePeak({ insCode: '1', tradeDate: 20261223, side: 'buy', volume: 100 });
    await repo.upsertDailyVolumes([['1', 20261223, 1000, 100]], 120);
    const diag = await repo.getDiagnostics();
    expect(diag.tables.watchlist).toBe(1);
    expect(diag.tables.queue_daily_history).toBe(1);
    expect(diag.tables.daily_volume).toBe(1);
    expect(diag.tables.missing_table_check ?? null).toBeNull();
  });

  it('exposes versions and reads closing snapshot through snapshot_cache', async () => {
    await repo.setSnapshot('closing_session_snapshot', {
      tradeDate: 20261221,
      stocks: [{ insCode: '1', priceClose: 100 }],
    });
    expect((await repo.getSnapshot('closing_session_snapshot')).data.stocks).toHaveLength(1);
  });
});
