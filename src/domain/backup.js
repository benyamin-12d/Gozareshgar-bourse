import { RULES, SETTING_PARAMS, normalizeSettingValue } from '../conditions/registry.js';
import { normalizeSymbol } from './normalize.js';
import { validateWatchlistRows } from './watchlistValidation.js';

export const BACKUP_FORMAT = 'bourse-pwa-backup';
export const BACKUP_VERSION = 1;

function backupWatchlistRow(row) {
  return {
    symbol: normalizeSymbol(row?.symbol ?? ''),
    ins_code: row?.ins_code ?? null,
    name: typeof row?.name === 'string' ? row.name : '',
    buy_price: row?.buy_price ?? null,
    sale_price: row?.sale_price ?? null,
    note: typeof row?.note === 'string' ? row.note : '',
    pe_cond_dir: row?.pe_cond_dir === 'cheaper' || row?.pe_cond_dir === 'expensive' ? row.pe_cond_dir : null,
    pe_cond_pct:
      row?.pe_cond_dir && Number.isFinite(Number(row?.pe_cond_pct)) ? Number(row.pe_cond_pct) : null,
  };
}

/**
 * ساخت فایل پشتیبان با ساختار ثابت (تولید سیستمی؛ ویرایشگر JSON کاربر نیست).
 */
export function serializeBackup({ watchlist = [], settings = {}, ruleToggles = {}, now = new Date() } = {}) {
  const cleanSettings = {};
  for (const param of SETTING_PARAMS) {
    if (Object.prototype.hasOwnProperty.call(settings, param.key)) {
      const normalized = normalizeSettingValue(param.key, settings[param.key]);
      if (normalized !== null) cleanSettings[param.key] = normalized;
    }
  }
  const cleanToggles = {};
  for (const rule of RULES) {
    if (Object.prototype.hasOwnProperty.call(ruleToggles, rule.id)) {
      cleanToggles[rule.id] = Boolean(ruleToggles[rule.id]);
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    watchlist: (Array.isArray(watchlist) ? watchlist : [])
      .map(backupWatchlistRow)
      .filter((row) => row.symbol),
    settings: cleanSettings,
    ruleToggles: cleanToggles,
  };
}

/**
 * تجزیهٔ متن فایل پشتیبان و اعتبارسنجی کامل آن.
 * @param {string} text
 * @returns {{ok: boolean, message?: string, value?: {watchlist: any[], settings: Record<string, any>, ruleToggles: Record<string, boolean>}}}
 */
export function parseBackupFile(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text ?? ''));
  } catch {
    return { ok: false, message: 'فایل انتخاب‌شده JSON معتبر نیست.' };
  }
  return validateBackup(parsed);
}

/**
 * @param {any} input
 */
export function validateBackup(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: 'ساختار فایل پشتیبان نامعتبر است.' };
  }
  if (input.format !== BACKUP_FORMAT) {
    return { ok: false, message: 'این فایل، پشتیبان گزارش‌گر بورس نیست (format نامعتبر است).' };
  }
  if (Number(input.version) !== BACKUP_VERSION) {
    return {
      ok: false,
      message: `نسخهٔ فایل پشتیبان پشتیبانی نمی‌شود (نسخهٔ ${input.version ?? 'نامشخص'}).`,
    };
  }
  const watchlistResult = validateWatchlistRows(input.watchlist ?? []);
  if (!watchlistResult.ok) {
    return { ok: false, message: `واچ‌لیست نامعتبر است: ${watchlistResult.message}` };
  }

  if (
    input.settings !== undefined &&
    (input.settings === null || typeof input.settings !== 'object' || Array.isArray(input.settings))
  ) {
    return { ok: false, message: 'بخش تنظیمات در فایل پشتیبان نامعتبر است.' };
  }
  const settings = {};
  if (input.settings) {
    for (const param of SETTING_PARAMS) {
      if (!Object.prototype.hasOwnProperty.call(input.settings, param.key)) continue;
      const normalized = normalizeSettingValue(param.key, input.settings[param.key]);
      if (normalized === null) {
        return {
          ok: false,
          message: `مقدار تنظیم «${param.label_fa}» در فایل پشتیبان نامعتبر است.`,
        };
      }
      settings[param.key] = normalized;
    }
  }

  if (
    input.ruleToggles !== undefined &&
    (input.ruleToggles === null || typeof input.ruleToggles !== 'object' || Array.isArray(input.ruleToggles))
  ) {
    return { ok: false, message: 'بخش قواعد در فایل پشتیبان نامعتبر است.' };
  }
  const ruleToggles = {};
  if (input.ruleToggles) {
    for (const rule of RULES) {
      if (!Object.prototype.hasOwnProperty.call(input.ruleToggles, rule.id)) continue;
      const value = input.ruleToggles[rule.id];
      if (typeof value !== 'boolean') {
        return { ok: false, message: `وضعیت قاعدهٔ «${rule.title_fa}» در فایل پشتیبان نامعتبر است.` };
      }
      ruleToggles[rule.id] = value;
    }
  }

  return { ok: true, value: { watchlist: watchlistResult.values, settings, ruleToggles } };
}

/**
 * خلاصهٔ اثر بازیابی برای پیش‌نمایش (ادغام پیش‌فرض یا جایگزینی کامل واچ‌لیست).
 * @param {{existingWatchlist?: any[], backup?: any, replaceWatchlist?: boolean}} [options]
 */
export function summarizeBackupRestore({ existingWatchlist = [], backup, replaceWatchlist = false } = {}) {
  const incoming = Array.isArray(backup?.watchlist) ? backup.watchlist : [];
  const existingSymbols = new Set(
    (existingWatchlist || []).map((row) => normalizeSymbol(row?.symbol ?? '').toLowerCase()).filter(Boolean),
  );
  const incomingSymbols = new Set();
  let add = 0;
  let update = 0;
  for (const row of incoming) {
    const key = normalizeSymbol(row?.symbol ?? '').toLowerCase();
    if (!key) continue;
    incomingSymbols.add(key);
    if (existingSymbols.has(key)) update += 1;
    else add += 1;
  }
  let keepExisting = 0;
  let remove = 0;
  for (const symbol of existingSymbols) {
    if (incomingSymbols.has(symbol)) continue;
    if (replaceWatchlist) remove += 1;
    else keepExisting += 1;
  }
  return {
    watchlistIncoming: incoming.length,
    add,
    update,
    remove,
    keepExisting,
    settingsCount: Object.keys(backup?.settings || {}).length,
    rulesCount: Object.keys(backup?.ruleToggles || {}).length,
  };
}
