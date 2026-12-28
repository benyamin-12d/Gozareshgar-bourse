import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/db/migrations.js';
import { runMigrations } from '../../src/db/migrate.js';
import { buildUpsertDailyVolumesStatements } from '../../src/db/sql.js';

/**
 * آداپتور هم‌شکل با DbClient/DbClient-like API برای اجرای Repository و migrations در Node.
 * از SQLite واقعی داخلی Node (node:sqlite) استفاده می‌کند؛ بدون WASM.
 */
export class NodeSqliteAdapter {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }

  async init(_wasmUrl, _options = {}) {
    const version = await this.migrate();
    const rows = await this.query('SELECT sqlite_version() AS version');
    return { storage: 'node-sqlite', version, sqliteVersion: rows[0]?.version ?? '' };
  }

  async migrate(migrations = MIGRATIONS) {
    return runMigrations(this, migrations);
  }

  async query(sql, params = []) {
    return this.db
      .prepare(sql)
      .all(...params)
      .map((row) => ({ ...row }));
  }

  async run(sql, params = []) {
    return this.db.prepare(sql).run(...params);
  }

  async exec(sql) {
    this.db.exec(sql);
  }

  async batch(statements) {
    if (!Array.isArray(statements) || statements.length === 0) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const statement of statements) {
        this.db.prepare(statement.sql).run(...(statement.params ?? []));
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw error;
    }
  }

  async upsertDailyVolumes(entries, keepDays = 120) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const statement of buildUpsertDailyVolumesStatements(entries, keepDays)) {
        this.db.prepare(statement.sql).run(...statement.params);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw error;
    }
  }

  async close() {
    this.db.close();
  }
}
