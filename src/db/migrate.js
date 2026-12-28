/**
 * اجرای مهاجرت‌های نسخه‌دار SQLite با PRAGMA user_version.
 * هر مهاجرت در یک تراکنش اجرا می‌شود؛ در صورت خطا rollback می‌شود.
 * @param {{query: Function, exec: Function}} db
 * @param {Array<{version: number, sql: string}>} migrations
 */
export async function runMigrations(db, migrations) {
  const versionRows = await db.query('PRAGMA user_version');
  let currentVersion = Number(versionRows[0]?.user_version ?? 0);
  for (const migration of migrations) {
    if (migration.version <= currentVersion) continue;
    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.exec(migration.sql);
      await db.exec(`PRAGMA user_version = ${Number(migration.version)}`);
      await db.exec('COMMIT');
      currentVersion = migration.version;
    } catch (error) {
      try {
        await db.exec('ROLLBACK');
      } catch {
        // rollback errors are ignored; the original error is more useful
      }
      throw error;
    }
  }
  return currentVersion;
}
