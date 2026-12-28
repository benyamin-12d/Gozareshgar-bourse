import SQLiteESMFactory from 'wa-sqlite/dist/wa-sqlite-async.mjs';
import * as SQLite from 'wa-sqlite';
import { AccessHandlePoolVFS } from 'wa-sqlite/src/examples/AccessHandlePoolVFS.js';
import { IDBBatchAtomicVFS } from 'wa-sqlite/src/examples/IDBBatchAtomicVFS.js';
import { MIGRATIONS } from './migrations.js';

let sqlite3 = null;
let db = null;
let vfs = null;
let storageMode = '';

function canUseOpfs() {
  try {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.storage?.getDirectory &&
      typeof FileSystemFileHandle !== 'undefined' &&
      typeof FileSystemFileHandle.prototype.createSyncAccessHandle === 'function'
    );
  } catch {
    return false;
  }
}

async function query(sql, params = []) {
  const rows = [];
  for await (const stmt of sqlite3.statements(db, sql)) {
    if (params && params.length > 0) {
      sqlite3.bind_collection(stmt, params);
    }
    const columns = sqlite3.column_names(stmt);
    while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
      const values = sqlite3.row(stmt);
      const row = {};
      for (let index = 0; index < columns.length; index += 1) {
        row[columns[index]] = values[index];
      }
      rows.push(row);
    }
  }
  return rows;
}

async function run(sql, params = []) {
  await sqlite3.run(db, sql, params);
}

async function exec(sql) {
  await sqlite3.exec(db, sql);
}

async function migrate() {
  const versionRows = await query('PRAGMA user_version');
  let currentVersion = Number(versionRows[0]?.user_version ?? 0);
  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    await exec('BEGIN IMMEDIATE');
    try {
      await exec(migration.sql);
      await exec(`PRAGMA user_version = ${Number(migration.version)}`);
      await exec('COMMIT');
      currentVersion = migration.version;
    } catch (error) {
      try {
        await exec('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw error;
    }
  }
}

async function init(wasmUrl, options = {}) {
  if (db) {
    return { storage: storageMode, version: MIGRATIONS[MIGRATIONS.length - 1].version };
  }

  sqlite3 = SQLite.Factory(
    await SQLiteESMFactory({
      locateFile: (file) => (file.endsWith('.wasm') ? wasmUrl : file),
    }),
  );

  const openFlags = SQLite.SQLITE_OPEN_READWRITE | SQLite.SQLITE_OPEN_CREATE;
  const forceIndexedDb = options?.storage === 'indexeddb';

  if (!forceIndexedDb && canUseOpfs()) {
    try {
      vfs = new AccessHandlePoolVFS('bourse-pwa-opfs');
      await vfs.isReady;
      sqlite3.vfs_register(vfs, false);
      db = await sqlite3.open_v2('bourse.sqlite', openFlags, vfs.name);
      storageMode = 'opfs';
    } catch (error) {
      console.warn('OPFS unavailable, falling back to IndexedDB:', error);
      if (db) {
        try {
          await sqlite3.close(db);
        } catch {
          // ignore
        }
        db = null;
      }
      vfs = null;
    }
  }

  if (!db) {
    vfs = new IDBBatchAtomicVFS('bourse-pwa-idb');
    sqlite3.vfs_register(vfs, true);
    db = await sqlite3.open_v2('bourse.sqlite', openFlags, vfs.name);
    storageMode = 'indexeddb';
  }

  await exec('PRAGMA foreign_keys = ON;');
  await run('PRAGMA busy_timeout = 5000;');
  await migrate();

  const sqliteVersionRows = await query('SELECT sqlite_version() AS version');
  return {
    storage: storageMode,
    version: MIGRATIONS[MIGRATIONS.length - 1].version,
    sqliteVersion: sqliteVersionRows[0]?.version ?? '',
  };
}

async function batch(statements) {
  if (!Array.isArray(statements) || statements.length === 0) return;
  await exec('BEGIN IMMEDIATE');
  try {
    for (const statement of statements) {
      await run(statement.sql, statement.params ?? []);
    }
    await exec('COMMIT');
  } catch (error) {
    try {
      await exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

async function upsertDailyVolumes(entries, keepDays = 120) {
  if (!Array.isArray(entries)) throw new Error('ورودی نامعتبر برای حجم‌های روزانه');
  if (!db) throw new Error('پایگاه داده آماده نیست');
  await exec('BEGIN IMMEDIATE');
  try {
    const chunkSize = 400;
    for (let offset = 0; offset < entries.length; offset += chunkSize) {
      const chunk = entries.slice(offset, offset + chunkSize);
      const placeholders = chunk.map(() => '(?, ?, ?, ?)').join(',');
      const params = [];
      for (const [insCode, date, volume, rawClose] of chunk) {
        const closeValue = Number(rawClose);
        params.push(
          String(insCode),
          Number(date),
          Number(volume),
          Number.isFinite(closeValue) && closeValue > 0 ? closeValue : null,
        );
      }
      await run(
        `INSERT INTO daily_volume(ins_code, date, volume, close) VALUES ${placeholders}
         ON CONFLICT(ins_code, date) DO UPDATE SET volume = excluded.volume, close = excluded.close`,
        params,
      );
    }
    const keep = Math.max(1, Math.floor(Number(keepDays) || 0) || 120);
    await run(
      `DELETE FROM daily_volume WHERE date NOT IN (
         SELECT DISTINCT date FROM daily_volume ORDER BY date DESC LIMIT ?
       )`,
      [keep],
    );
    await exec('COMMIT');
  } catch (error) {
    try {
      await exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

async function close() {
  try {
    if (db && sqlite3) {
      await sqlite3.close(db);
    }
  } catch {
    // ignore
  }
  try {
    if (vfs && typeof vfs.close === 'function') {
      await vfs.close();
    }
  } catch {
    // ignore
  }
  db = null;
  sqlite3 = null;
  vfs = null;
  storageMode = '';
}

const handlers = {
  init: (wasmUrl, options) => init(wasmUrl, options),
  query: (sql, params) => query(sql, params ?? []),
  run: (sql, params) => run(sql, params ?? []),
  exec: (sql) => exec(sql),
  batch: (statements) => batch(statements),
  upsertDailyVolumes: (entries, keepDays) => upsertDailyVolumes(entries, keepDays),
  close: () => close(),
};

let chain = Promise.resolve();

self.addEventListener('message', (event) => {
  const { id, method, args } = event.data ?? {};
  chain = chain.then(async () => {
    try {
      const handler = handlers[method];
      if (!handler) throw new Error(`عملیات پایگاه داده ناشناخته است: ${method}`);
      const result = await handler(...(args ?? []));
      self.postMessage({ id, ok: true, result });
    } catch (error) {
      self.postMessage({
        id,
        ok: false,
        error: {
          message: error?.message ?? String(error),
          code: error?.code ?? null,
          stack: error?.stack ?? null,
        },
      });
    }
  });
});
