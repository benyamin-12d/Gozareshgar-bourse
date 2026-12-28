import {
  RULES,
  RULE_DEFAULTS,
  SETTING_PARAMS,
  defaultSettings,
  normalizeSettingValue,
} from '../conditions/registry.js';

function parseJson(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function mapWatchlistRow(row) {
  return {
    id: row.id,
    symbol: row.symbol,
    ins_code: row.ins_code ?? null,
    name: row.name ?? '',
    buy_price: row.buy_price ?? null,
    sale_price: row.sale_price ?? null,
    note: row.note ?? '',
    pe_cond_dir: row.pe_cond_dir ?? null,
    pe_cond_pct: row.pe_cond_pct ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class Repository {
  constructor(db) {
    this.db = db;
  }

  async initializeDefaults() {
    const statements = [];
    for (const param of SETTING_PARAMS) {
      statements.push({
        sql: 'INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)',
        params: [param.key, JSON.stringify(param.default)],
      });
    }
    for (const rule of RULES) {
      statements.push({
        sql: 'INSERT OR IGNORE INTO rule_toggles(rule_id, enabled) VALUES (?, ?)',
        params: [rule.id, rule.enabledByDefault ? 1 : 0],
      });
    }
    if (statements.length > 0) await this.db.batch(statements);
  }

  async getSettings() {
    const settings = defaultSettings();
    const rows = await this.db.query('SELECT key, value FROM settings');
    const stored = new Map(rows.map((row) => [row.key, parseJson(row.value, undefined)]));
    for (const param of SETTING_PARAMS) {
      if (!stored.has(param.key)) continue;
      const normalized = normalizeSettingValue(param.key, stored.get(param.key));
      if (normalized !== null) settings[param.key] = normalized;
    }
    return settings;
  }

  async setSetting(key, value) {
    await this.db.run(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, JSON.stringify(value)],
    );
  }

  async getRuleToggles() {
    const toggles = { ...RULE_DEFAULTS };
    const rows = await this.db.query('SELECT rule_id, enabled FROM rule_toggles');
    const known = new Set(RULES.map((rule) => rule.id));
    for (const row of rows) {
      if (known.has(row.rule_id)) toggles[row.rule_id] = Number(row.enabled) === 1;
    }
    return toggles;
  }

  async setRuleToggle(ruleId, enabled) {
    await this.db.run(
      'INSERT INTO rule_toggles(rule_id, enabled) VALUES (?, ?) ON CONFLICT(rule_id) DO UPDATE SET enabled = excluded.enabled',
      [ruleId, enabled ? 1 : 0],
    );
  }

  async getWatchlist() {
    const rows = await this.db.query('SELECT * FROM watchlist ORDER BY id ASC');
    return rows.map(mapWatchlistRow);
  }

  async getWatchlistRowBySymbol(symbol) {
    const rows = await this.db.query('SELECT * FROM watchlist WHERE symbol = ? COLLATE NOCASE LIMIT 1', [
      symbol,
    ]);
    return rows[0] ? mapWatchlistRow(rows[0]) : null;
  }

  async getWatchlistRowById(id) {
    const rows = await this.db.query('SELECT * FROM watchlist WHERE id = ? LIMIT 1', [id]);
    return rows[0] ? mapWatchlistRow(rows[0]) : null;
  }

  async saveWatchlistItem(item) {
    const now = new Date().toISOString();
    const note = item.note ?? '';
    const peDir =
      item.pe_cond_dir === 'cheaper' || item.pe_cond_dir === 'expensive' ? item.pe_cond_dir : null;
    const pePct = peDir && Number.isFinite(Number(item.pe_cond_pct)) ? Number(item.pe_cond_pct) : null;
    const buyPrice = item.buy_price === null || item.buy_price === undefined ? null : Number(item.buy_price);
    const salePrice =
      item.sale_price === null || item.sale_price === undefined ? null : Number(item.sale_price);
    if (item.id) {
      await this.db.run(
        `UPDATE watchlist
         SET symbol = ?, ins_code = ?, name = ?, buy_price = ?, sale_price = ?, note = ?,
             pe_cond_dir = ?, pe_cond_pct = ?, updated_at = ?
         WHERE id = ?`,
        [
          item.symbol,
          item.ins_code ?? null,
          item.name ?? '',
          Number.isFinite(buyPrice) ? buyPrice : null,
          Number.isFinite(salePrice) ? salePrice : null,
          note,
          peDir,
          pePct,
          now,
          item.id,
        ],
      );
      return this.getWatchlistRowById(item.id);
    }
    await this.db.run(
      `INSERT INTO watchlist(symbol, ins_code, name, buy_price, sale_price, note, pe_cond_dir, pe_cond_pct, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.symbol,
        item.ins_code ?? null,
        item.name ?? '',
        Number.isFinite(buyPrice) ? buyPrice : null,
        Number.isFinite(salePrice) ? salePrice : null,
        note,
        peDir,
        pePct,
        now,
        now,
      ],
    );
    return this.getWatchlistRowBySymbol(item.symbol);
  }

  async updateWatchlistIdentity(id, { insCode, name }) {
    await this.db.run('UPDATE watchlist SET ins_code = ?, name = ? WHERE id = ?', [
      insCode ?? null,
      name ?? '',
      id,
    ]);
  }

  async deleteWatchlistItem(id) {
    await this.db.run('DELETE FROM watchlist WHERE id = ?', [id]);
  }

  async getSnapshot(key) {
    const rows = await this.db.query('SELECT json, updated_at FROM snapshot_cache WHERE key = ? LIMIT 1', [
      key,
    ]);
    if (!rows[0]) return { data: null, updatedAt: null };
    return { data: parseJson(rows[0].json, null), updatedAt: rows[0].updated_at };
  }

  async setSnapshot(key, data) {
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO snapshot_cache(key, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      [key, JSON.stringify(data), now],
    );
    return now;
  }

  async getSectorCache() {
    const rows = await this.db.query('SELECT * FROM sector_pe_cache');
    return new Map(rows.map((row) => [String(row.sector_code), { ...row }]));
  }

  async setSectorCache({
    sectorCode,
    sectorName,
    sectorPe,
    source = 'direct',
    updatedAt = new Date().toISOString(),
  }) {
    await this.db.run(
      `INSERT INTO sector_pe_cache(sector_code, sector_name, sector_pe, source, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(sector_code) DO UPDATE SET
         sector_name = excluded.sector_name,
         sector_pe = excluded.sector_pe,
         source = excluded.source,
         updated_at = excluded.updated_at`,
      [String(sectorCode), sectorName ?? '', Number.isFinite(sectorPe) ? sectorPe : null, source, updatedAt],
    );
  }

  async getInstrumentInfoCache() {
    const rows = await this.db.query('SELECT * FROM instrument_info_cache');
    const map = new Map();
    for (const row of rows) {
      const info = parseJson(row.json, null);
      if (info) map.set(String(row.ins_code), { ...info, updatedAt: row.updated_at });
    }
    return map;
  }

  async setInstrumentInfoCache(insCode, info) {
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO instrument_info_cache(ins_code, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(ins_code) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      [String(insCode), JSON.stringify(info), now],
    );
    return now;
  }

  async getDailyVolumeCount() {
    const rows = await this.db.query('SELECT COUNT(*) AS count FROM daily_volume');
    return Number(rows[0]?.count ?? 0);
  }

  async getDailyCloseCount() {
    const rows = await this.db.query(
      'SELECT COUNT(*) AS count FROM daily_volume WHERE close IS NOT NULL AND close > 0',
    );
    return Number(rows[0]?.count ?? 0);
  }

  async getVolumeMap(days) {
    const limit = Math.max(1, Math.floor(Number(days) || 20));
    const rows = await this.db.query(
      `SELECT ins_code,
              AVG(CASE WHEN volume > 0 THEN volume END) AS avg_volume,
              COUNT(CASE WHEN volume > 0 THEN volume END) AS days
       FROM daily_volume
       WHERE date IN (SELECT DISTINCT date FROM daily_volume ORDER BY date DESC LIMIT ?)
       GROUP BY ins_code
       HAVING AVG(CASE WHEN volume > 0 THEN volume END) IS NOT NULL`,
      [limit],
    );
    const map = new Map();
    for (const row of rows) {
      map.set(String(row.ins_code), {
        avgVolume: Number(row.avg_volume),
        days: Number(row.days),
      });
    }
    return map;
  }

  async getDailyCloseMap() {
    const rows = await this.db.query(
      'SELECT ins_code, date, close FROM daily_volume WHERE close IS NOT NULL AND close > 0 ORDER BY date DESC',
    );
    const map = new Map();
    for (const row of rows) {
      const code = String(row.ins_code);
      let byDate = map.get(code);
      if (!byDate) {
        byDate = new Map();
        map.set(code, byDate);
      }
      byDate.set(Number(row.date), Number(row.close));
    }
    return map;
  }

  async getDailyVolumeDates() {
    const rows = await this.db.query(
      'SELECT DISTINCT date FROM daily_volume WHERE date > 0 ORDER BY date DESC',
    );
    return rows.map((row) => Number(row.date));
  }

  async upsertDailyVolumes(entries, keepDays = 120) {
    await this.db.upsertDailyVolumes(entries, keepDays);
  }

  async saveQueueLivePeak({ insCode, tradeDate, side, volume }) {
    if (!insCode || !Number.isFinite(Number(tradeDate))) return;
    if (side !== 'buy' && side !== 'sell') return;
    if (!(Number(volume) > 0)) return;
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO queue_daily_history(
         ins_code, trade_date, buy_peak, sell_peak,
         buy_episodes, sell_episodes, source, fetched_at
       )
       VALUES (?, ?, ?, ?, ?, ?, 'live', ?)
       ON CONFLICT(ins_code, trade_date) DO UPDATE SET
         buy_peak = CASE WHEN excluded.buy_peak > buy_peak THEN excluded.buy_peak ELSE buy_peak END,
         sell_peak = CASE WHEN excluded.sell_peak > sell_peak THEN excluded.sell_peak ELSE sell_peak END,
         buy_episodes = CASE
           WHEN excluded.buy_episodes > buy_episodes THEN excluded.buy_episodes
           ELSE buy_episodes
         END,
         sell_episodes = CASE
           WHEN excluded.sell_episodes > sell_episodes THEN excluded.sell_episodes
           ELSE sell_episodes
         END,
         source = CASE WHEN source = 'historical' THEN 'historical' ELSE 'live' END,
         fetched_at = excluded.fetched_at`,
      [
        String(insCode),
        Number(tradeDate),
        side === 'buy' ? Number(volume) : 0,
        side === 'sell' ? Number(volume) : 0,
        side === 'buy' ? 1 : 0,
        side === 'sell' ? 1 : 0,
        now,
      ],
    );
  }

  async saveQueueHistoricalDay({
    insCode,
    tradeDate,
    buyPeak = 0,
    sellPeak = 0,
    buyEpisodes = 0,
    sellEpisodes = 0,
    fetchedAt = new Date().toISOString(),
  }) {
    if (!insCode || !Number.isFinite(Number(tradeDate))) return;
    await this.db.run(
      `INSERT INTO queue_daily_history(
         ins_code, trade_date, buy_peak, sell_peak,
         buy_episodes, sell_episodes, source, fetched_at
       )
       VALUES (?, ?, ?, ?, ?, ?, 'historical', ?)
       ON CONFLICT(ins_code, trade_date) DO UPDATE SET
         buy_peak = excluded.buy_peak,
         sell_peak = excluded.sell_peak,
         buy_episodes = excluded.buy_episodes,
         sell_episodes = excluded.sell_episodes,
         source = 'historical',
         fetched_at = excluded.fetched_at`,
      [
        String(insCode),
        Number(tradeDate),
        Math.max(0, Number(buyPeak) || 0),
        Math.max(0, Number(sellPeak) || 0),
        Math.max(0, Math.round(Number(buyEpisodes) || 0)),
        Math.max(0, Math.round(Number(sellEpisodes) || 0)),
        fetchedAt,
      ],
    );
  }

  async getQueueCachedDates(insCode, fromDate, beforeDate) {
    const start = Number(fromDate);
    const end = Number(beforeDate);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return new Set();
    const rows = await this.db.query(
      `SELECT trade_date FROM queue_daily_history
       WHERE ins_code = ? AND trade_date >= ? AND trade_date < ?`,
      [String(insCode), start, end],
    );
    return new Set(rows.map((row) => Number(row.trade_date)));
  }

  async getQueueStats(insCode, side, beforeDate, windowStartDate) {
    const start = Number(windowStartDate);
    if (!Number.isFinite(start)) return { avgVolume: 0, count: 0, days: 0 };
    const column = side === 'sell' ? 'sell_peak' : 'buy_peak';
    const rows = await this.db.query(
      `SELECT ${column} AS peak FROM queue_daily_history
       WHERE ins_code = ? AND trade_date >= ? AND trade_date < ? AND ${column} > 0
       ORDER BY trade_date DESC`,
      [String(insCode), start, Number(beforeDate)],
    );
    const count = rows.length;
    if (count === 0) return { avgVolume: 0, count: 0, days: 0 };
    const sum = rows.reduce((total, row) => total + Number(row.peak || 0), 0);
    return { avgVolume: sum / count, count, days: count };
  }

  async getPriceHistoryCache(insCode) {
    const rows = await this.db.query(
      'SELECT json, updated_at FROM price_history_cache WHERE ins_code = ? LIMIT 1',
      [String(insCode)],
    );
    if (!rows[0]) return null;
    return { rows: parseJson(rows[0].json, []), updatedAt: rows[0].updated_at };
  }

  async getAllPriceHistoryCache() {
    const rows = await this.db.query('SELECT * FROM price_history_cache');
    const map = new Map();
    for (const row of rows) {
      map.set(String(row.ins_code), { rows: parseJson(row.json, []), updatedAt: row.updated_at });
    }
    return map;
  }

  async setPriceHistoryCache(insCode, priceRows) {
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO price_history_cache(ins_code, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(ins_code) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      [String(insCode), JSON.stringify(priceRows), now],
    );
    return now;
  }

  async getFlowCache(insCode) {
    const rows = await this.db.query('SELECT * FROM real_flow_cache WHERE ins_code = ? LIMIT 1', [
      String(insCode),
    ]);
    if (!rows[0]) return null;
    const data = parseJson(rows[0].json, null);
    if (!data) return null;
    return {
      tradeDate: Number(rows[0].trade_date),
      records: Array.isArray(data.records) ? data.records : [],
      fetchedAt: data.fetchedAt ?? rows[0].updated_at,
      updatedAt: rows[0].updated_at,
    };
  }

  async getAllFlowCache() {
    const rows = await this.db.query('SELECT * FROM real_flow_cache');
    const map = new Map();
    for (const row of rows) {
      const data = parseJson(row.json, null);
      if (!data) continue;
      map.set(String(row.ins_code), {
        tradeDate: Number(row.trade_date),
        records: Array.isArray(data.records) ? data.records : [],
        fetchedAt: data.fetchedAt ?? row.updated_at,
        updatedAt: row.updated_at,
      });
    }
    return map;
  }

  async setFlowCache(insCode, tradeDate, records) {
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO real_flow_cache(ins_code, trade_date, json, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(ins_code) DO UPDATE SET trade_date = excluded.trade_date, json = excluded.json, updated_at = excluded.updated_at`,
      [String(insCode), Number(tradeDate), JSON.stringify({ records, fetchedAt: now }), now],
    );
    return now;
  }

  /**
   * هرس کش‌های قدیمی غیرواچ‌لیست و ردیف‌های قدیمی تاریخچهٔ صف.
   * daily_volume به سقف ۱۲۰ روز خود متکی است و sector_pe_cache هرس نمی‌شود.
   * @param {{keepCodes?: string[], nowIso?: string, staleDays?: number, queueKeepDates?: number}} [options]
   */
  async pruneCaches({
    keepCodes = [],
    nowIso = new Date().toISOString(),
    staleDays = 30,
    queueKeepDates = 240,
  } = {}) {
    const nowMs = Date.parse(nowIso);
    const safeDays = Math.max(0, Number(staleDays) || 0);
    const cutoffIso = Number.isFinite(nowMs)
      ? new Date(nowMs - safeDays * 24 * 60 * 60 * 1000).toISOString()
      : String(nowIso);
    const codes = [...new Set((keepCodes || []).map((code) => String(code)).filter(Boolean))];
    const placeholders = codes.map(() => '?').join(', ');
    const deleteOld = async (table) => {
      const where = codes.length ? `updated_at < ? AND ins_code NOT IN (${placeholders})` : 'updated_at < ?';
      try {
        const result = await this.db.run(`DELETE FROM ${table} WHERE ${where}`, [cutoffIso, ...codes]);
        return Number(result?.changes ?? result?.rowsAffected ?? 0) || 0;
      } catch {
        return 0;
      }
    };
    const priceHistory = await deleteOld('price_history_cache');
    const flowCache = await deleteOld('real_flow_cache');
    const instrumentInfo = await deleteOld('instrument_info_cache');
    let queueRows = 0;
    const keepDates = Math.floor(Number(queueKeepDates) || 0);
    if (keepDates >= 1) {
      try {
        const result = await this.db.run(
          `DELETE FROM queue_daily_history WHERE trade_date NOT IN (
             SELECT DISTINCT trade_date FROM queue_daily_history ORDER BY trade_date DESC LIMIT ?
           )`,
          [keepDates],
        );
        queueRows = Number(result?.changes ?? result?.rowsAffected ?? 0) || 0;
      } catch {
        queueRows = 0;
      }
    }
    return { priceHistory, flowCache, instrumentInfo, queueRows };
  }

  /**
   * اعمال اتمیک پشتیبان (واچ‌لیست، تنظیمات، قواعد) در یک تراکنش.
   * @param {{watchlist?: any[], settings?: Record<string, any>, ruleToggles?: Record<string, boolean>, replaceWatchlist?: boolean, now?: Date}} backup
   */
  async applyBackup({
    watchlist = [],
    settings = {},
    ruleToggles = {},
    replaceWatchlist = false,
    now = new Date(),
  } = {}) {
    const iso = now instanceof Date ? now.toISOString() : String(now);
    const statements = [];
    if (replaceWatchlist) {
      statements.push({ sql: 'DELETE FROM watchlist', params: [] });
    }
    for (const row of watchlist || []) {
      const symbol = String(row?.symbol ?? '').trim();
      if (!symbol) continue;
      const peDir = row.pe_cond_dir === 'cheaper' || row.pe_cond_dir === 'expensive' ? row.pe_cond_dir : null;
      const pePct = peDir && Number.isFinite(Number(row.pe_cond_pct)) ? Number(row.pe_cond_pct) : null;
      const buyPrice =
        row.buy_price === null || row.buy_price === undefined || row.buy_price === ''
          ? null
          : Number(row.buy_price);
      const salePrice =
        row.sale_price === null || row.sale_price === undefined || row.sale_price === ''
          ? null
          : Number(row.sale_price);
      const params = [
        symbol,
        row.ins_code ?? null,
        row.name ?? '',
        Number.isFinite(buyPrice) ? buyPrice : null,
        Number.isFinite(salePrice) ? salePrice : null,
        row.note ?? '',
        peDir,
        pePct,
      ];
      if (replaceWatchlist) {
        statements.push({
          sql: `INSERT INTO watchlist(symbol, ins_code, name, buy_price, sale_price, note, pe_cond_dir, pe_cond_pct, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [...params, iso, iso],
        });
      } else {
        statements.push({
          sql: `INSERT INTO watchlist(symbol, ins_code, name, buy_price, sale_price, note, pe_cond_dir, pe_cond_pct, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol) DO UPDATE SET
                  ins_code = excluded.ins_code,
                  name = excluded.name,
                  buy_price = excluded.buy_price,
                  sale_price = excluded.sale_price,
                  note = excluded.note,
                  pe_cond_dir = excluded.pe_cond_dir,
                  pe_cond_pct = excluded.pe_cond_pct,
                  updated_at = excluded.updated_at`,
          params: [...params, iso, iso],
        });
      }
    }
    for (const [key, value] of Object.entries(settings || {})) {
      statements.push({
        sql: 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        params: [key, JSON.stringify(value)],
      });
    }
    for (const [ruleId, enabled] of Object.entries(ruleToggles || {})) {
      statements.push({
        sql: 'INSERT INTO rule_toggles(rule_id, enabled) VALUES (?, ?) ON CONFLICT(rule_id) DO UPDATE SET enabled = excluded.enabled',
        params: [ruleId, enabled ? 1 : 0],
      });
    }
    if (statements.length > 0) await this.db.batch(statements);
    return {
      watchlist: (watchlist || []).length,
      settings: Object.keys(settings || {}).length,
      ruleToggles: Object.keys(ruleToggles || {}).length,
    };
  }

  /**
   * خلاصهٔ تشخیص پایگاه داده: شمارش ردیف‌های جدول‌ها، نسخهٔ طرح و حجم تقریبی.
   * @returns {Promise<{tables: Record<string, number|null>, schemaVersion: number, sizeBytes: number|null}>}
   */
  async getDiagnostics() {
    const tablesToCount = [
      'watchlist',
      'settings',
      'rule_toggles',
      'daily_volume',
      'queue_daily_history',
      'sector_pe_cache',
      'snapshot_cache',
      'price_history_cache',
      'real_flow_cache',
      'instrument_info_cache',
    ];
    const tables = {};
    for (const table of tablesToCount) {
      try {
        const rows = await this.db.query(`SELECT COUNT(*) AS c FROM ${table}`);
        tables[table] = Number(rows[0]?.c ?? 0);
      } catch {
        tables[table] = null;
      }
    }
    let schemaVersion = 0;
    try {
      const rows = await this.db.query('PRAGMA user_version');
      schemaVersion = Number(rows[0]?.user_version ?? 0);
    } catch {
      schemaVersion = 0;
    }
    let sizeBytes = null;
    try {
      const pageCount = await this.db.query('PRAGMA page_count');
      const pageSize = await this.db.query('PRAGMA page_size');
      const pages = Number(pageCount[0]?.page_count ?? 0);
      const bytes = Number(pageSize[0]?.page_size ?? 0);
      if (pages > 0 && bytes > 0) sizeBytes = pages * bytes;
    } catch {
      sizeBytes = null;
    }
    return { tables, schemaVersion, sizeBytes };
  }
}
