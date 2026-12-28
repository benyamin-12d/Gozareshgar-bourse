/**
 * سازندگان SQL مشترک بین Worker مرورگر و آزمون‌های Node (node:sqlite).
 */
export const UPSERT_DAILY_VOLUME_CHUNK_SIZE = 400;
export const DEFAULT_DAILY_VOLUME_KEEP_DAYS = 120;

/**
 * @param {[string, number, number, number|null] | {insCode: string, date: number, volume: number, close?: number|null}} entry
 * @returns {[string, number, number, number | null]}
 */
export function dailyVolumeParams(entry) {
  const [rawInsCode, rawDate, rawVolume, rawClose] = Array.isArray(entry)
    ? entry
    : [entry?.insCode, entry?.date, entry?.volume, entry?.close];
  const closeValue = Number(rawClose);
  return [
    String(rawInsCode),
    Number(rawDate),
    Number(rawVolume),
    Number.isFinite(closeValue) && closeValue > 0 ? closeValue : null,
  ];
}

/**
 * @param {number} chunkSize
 */
export function buildUpsertDailyVolumesChunkSql(chunkSize) {
  const placeholders = Array.from({ length: chunkSize }, () => '(?, ?, ?, ?)').join(',');
  return `INSERT INTO daily_volume(ins_code, date, volume, close) VALUES ${placeholders}
     ON CONFLICT(ins_code, date) DO UPDATE SET volume = excluded.volume, close = excluded.close`;
}

export function buildPruneDailyVolumesSql() {
  return `DELETE FROM daily_volume WHERE date NOT IN (
     SELECT DISTINCT date FROM daily_volume ORDER BY date DESC LIMIT ?
   )`;
}

/**
 * فهرست دستورهای آمادهٔ درج/به‌روزرسانی حجم‌های روزانه + هرس تاریخ‌های قدیمی.
 * @param {Array<[string, number, number, number|null] | object>} entries
 * @param {number} [keepDays]
 * @returns {Array<{sql: string, params: any[]}>}
 */
export function buildUpsertDailyVolumesStatements(entries, keepDays = DEFAULT_DAILY_VOLUME_KEEP_DAYS) {
  if (!Array.isArray(entries)) throw new Error('ورودی نامعتبر برای حجم‌های روزانه');
  const statements = [];
  const chunkSize = UPSERT_DAILY_VOLUME_CHUNK_SIZE;
  for (let offset = 0; offset < entries.length; offset += chunkSize) {
    const chunk = entries.slice(offset, offset + chunkSize);
    const params = [];
    for (const entry of chunk) params.push(...dailyVolumeParams(entry));
    statements.push({
      sql: buildUpsertDailyVolumesChunkSql(chunk.length),
      params,
    });
  }
  const keep = Math.max(1, Math.floor(Number(keepDays) || 0) || DEFAULT_DAILY_VOLUME_KEEP_DAYS);
  statements.push({ sql: buildPruneDailyVolumesSql(), params: [keep] });
  return statements;
}
