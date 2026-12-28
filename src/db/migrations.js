export const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS watchlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL COLLATE NOCASE UNIQUE,
        ins_code TEXT,
        name TEXT,
        buy_price REAL,
        sale_price REAL,
        note TEXT NOT NULL DEFAULT '',
        pe_cond_dir TEXT CHECK (pe_cond_dir IS NULL OR pe_cond_dir IN ('cheaper', 'expensive')),
        pe_cond_pct REAL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rule_toggles (
        rule_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS daily_volume (
        ins_code TEXT NOT NULL,
        date INTEGER NOT NULL,
        volume REAL NOT NULL,
        PRIMARY KEY (ins_code, date)
      );
      CREATE INDEX IF NOT EXISTS idx_daily_volume_date ON daily_volume(date);

      CREATE TABLE IF NOT EXISTS sector_pe_cache (
        sector_code TEXT PRIMARY KEY,
        sector_name TEXT,
        sector_pe REAL,
        source TEXT NOT NULL DEFAULT 'direct',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS snapshot_cache (
        key TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS queue_history (
        ins_code TEXT NOT NULL,
        trade_date INTEGER NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
        volume REAL NOT NULL,
        avg_price REAL,
        observed_at TEXT NOT NULL,
        PRIMARY KEY (ins_code, trade_date)
      );
      CREATE INDEX IF NOT EXISTS idx_queue_history_lookup
        ON queue_history(ins_code, side, trade_date DESC);

      CREATE TABLE IF NOT EXISTS price_history_cache (
        ins_code TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS real_flow_cache (
        ins_code TEXT PRIMARY KEY,
        trade_date INTEGER NOT NULL,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS instrument_info_cache (
        ins_code TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE daily_volume ADD COLUMN close REAL;
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE IF NOT EXISTS queue_daily_history (
        ins_code TEXT NOT NULL,
        trade_date INTEGER NOT NULL,
        buy_peak REAL NOT NULL DEFAULT 0,
        sell_peak REAL NOT NULL DEFAULT 0,
        buy_episodes INTEGER NOT NULL DEFAULT 0,
        sell_episodes INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'live',
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (ins_code, trade_date)
      );
      CREATE INDEX IF NOT EXISTS idx_queue_daily_history_lookup
        ON queue_daily_history(ins_code, trade_date DESC);

      INSERT OR IGNORE INTO queue_daily_history(
        ins_code, trade_date, buy_peak, sell_peak,
        buy_episodes, sell_episodes, source, fetched_at
      )
      SELECT
        ins_code,
        trade_date,
        CASE WHEN side = 'buy' THEN volume ELSE 0 END,
        CASE WHEN side = 'sell' THEN volume ELSE 0 END,
        CASE WHEN side = 'buy' THEN 1 ELSE 0 END,
        CASE WHEN side = 'sell' THEN 1 ELSE 0 END,
        'legacy',
        observed_at
      FROM queue_history;
    `,
  },
  {
    version: 4,
    sql: `
      DROP TABLE IF EXISTS queue_history;
    `,
  },
];
