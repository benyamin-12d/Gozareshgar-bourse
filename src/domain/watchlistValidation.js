import { normalizeSymbol } from './normalize.js';
import { parseOptionalNumber } from '../utils/format.js';

/**
 * اعتبارسنجی خالص فرم سهم (بدون DOM). پیام‌ها باید با متن رابط کاربری یکسان بمانند.
 * @param {{
 *   symbolRaw?: string,
 *   buyRaw?: string,
 *   saleRaw?: string,
 *   noteRaw?: string,
 *   peEnabled?: boolean,
 *   peDirRaw?: string,
 *   pePctRaw?: string,
 *   stocksBySymbol?: Map<string, any>,
 *   stocksCount?: number,
 *   watchlist?: Array<{id?: number|null, symbol?: string}>,
 *   draft?: {id: number|null, ins_code?: string|null, name?: string},
 * }} [input]
 */
export function validateStockFormInput({
  symbolRaw = '',
  buyRaw = '',
  saleRaw = '',
  noteRaw = '',
  peEnabled = false,
  peDirRaw = '',
  pePctRaw = '',
  stocksBySymbol = new Map(),
  stocksCount = 0,
  watchlist = [],
  draft = { id: null },
} = {}) {
  const symbol = normalizeSymbol(symbolRaw || '');
  if (!symbol) {
    return { ok: false, field: 'symbol', message: 'نماد سهم را وارد کنید.' };
  }
  const stock = stocksCount > 0 ? stocksBySymbol.get(symbol) || null : null;
  if (stocksCount > 0 && !stock) {
    return {
      ok: false,
      field: 'symbol',
      message: `نماد «${symbol}» در اسنپ‌شات فعلی بازار پیدا نشد. نماد را از پیشنهادها انتخاب کنید.`,
    };
  }
  const duplicate = (watchlist || []).some(
    (row) => row.id !== draft.id && normalizeSymbol(row.symbol).toLowerCase() === symbol.toLowerCase(),
  );
  if (duplicate) {
    return { ok: false, field: 'symbol', message: 'این نماد قبلاً به واچ‌لیست اضافه شده است.' };
  }

  const buyParsed = parseOptionalNumber(buyRaw || '');
  if (!buyParsed.valid || (buyParsed.value !== null && !(buyParsed.value > 0))) {
    return {
      ok: false,
      field: 'buy',
      message: 'قیمت هدف خرید باید عددی بزرگ‌تر از صفر باشد یا خالی بماند.',
    };
  }
  const saleParsed = parseOptionalNumber(saleRaw || '');
  if (!saleParsed.valid || (saleParsed.value !== null && !(saleParsed.value > 0))) {
    return {
      ok: false,
      field: 'sale',
      message: 'قیمت هدف فروش باید عددی بزرگ‌تر از صفر باشد یا خالی بماند.',
    };
  }

  let peDir = null;
  let pePct = null;
  if (peEnabled) {
    peDir = peDirRaw === 'expensive' ? 'expensive' : 'cheaper';
    const pctParsed = parseOptionalNumber(pePctRaw || '');
    if (!pctParsed.valid || pctParsed.value === null || !(pctParsed.value > 0) || pctParsed.value > 1000) {
      return {
        ok: false,
        field: 'pePct',
        message: 'آستانهٔ نزدیکی به P/E صنعت باید عددی بزرگ‌تر از صفر و حداکثر ۱۰۰۰ باشد.',
      };
    }
    pePct = pctParsed.value;
  }

  return {
    ok: true,
    item: {
      id: draft.id ?? null,
      symbol,
      ins_code: stock?.insCode ?? draft.ins_code ?? null,
      name: stock?.name ?? draft.name ?? '',
      buy_price: buyParsed.value,
      sale_price: saleParsed.value,
      note: (noteRaw || '').trim(),
      pe_cond_dir: peDir,
      pe_cond_pct: pePct,
    },
  };
}

const PE_DIRS = new Set(['cheaper', 'expensive']);

/**
 * اعتبارسنجی یک ردیف واچ‌لیست (مثلاً ورودی پشتیبان‌گیری).
 * @param {any} row
 */
export function validateWatchlistRow(row) {
  if (!row || typeof row !== 'object') {
    return { ok: false, message: 'ردیف واچ‌لیست نامعتبر است.' };
  }
  const symbol = normalizeSymbol(typeof row.symbol === 'string' ? row.symbol : '');
  if (!symbol || symbol.length > 60) {
    return { ok: false, message: 'نماد سهم نامعتبر است.' };
  }
  const normalizePriceField = (value) => {
    if (value === null || value === undefined || value === '') return { ok: true, value: null };
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return { ok: false };
    return { ok: true, value: numeric };
  };
  const buy = normalizePriceField(row.buy_price);
  if (!buy.ok) return { ok: false, message: `قیمت هدف خرید «${symbol}» نامعتبر است.` };
  const sale = normalizePriceField(row.sale_price);
  if (!sale.ok) return { ok: false, message: `قیمت هدف فروش «${symbol}» نامعتبر است.` };
  const peDir = row.pe_cond_dir ?? null;
  if (peDir !== null && !PE_DIRS.has(peDir)) {
    return { ok: false, message: `جهت شرط P/E برای «${symbol}» نامعتبر است.` };
  }
  let pePct = row.pe_cond_pct ?? null;
  if (pePct !== null) {
    const numeric = Number(pePct);
    if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1000) {
      return { ok: false, message: `آستانهٔ P/E برای «${symbol}» نامعتبر است.` };
    }
    pePct = numeric;
  }
  if (peDir === null) pePct = null;
  return {
    ok: true,
    value: {
      symbol,
      ins_code: row.ins_code ? String(row.ins_code) : null,
      name: typeof row.name === 'string' ? row.name.trim().slice(0, 120) : '',
      buy_price: buy.value,
      sale_price: sale.value,
      note: typeof row.note === 'string' ? row.note.trim().slice(0, 500) : '',
      pe_cond_dir: peDir,
      pe_cond_pct: pePct,
    },
  };
}

/**
 * اعتبارسنجی دسته‌ای ردیف‌های واچ‌لیست و حذف تکراری‌ها بر اساس نماد.
 * @param {any[]} rows
 */
export function validateWatchlistRows(rows) {
  if (!Array.isArray(rows)) return { ok: false, message: 'ساختار واچ‌لیست نامعتبر است.' };
  const seen = new Set();
  const values = [];
  for (const row of rows) {
    const result = validateWatchlistRow(row);
    if (!result.ok) return result;
    const key = result.value.symbol.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    values.push(result.value);
  }
  return { ok: true, values };
}
