import { normalizePersianText } from '../utils/format.js';
import { isOrdinaryStock, normalizeSymbol } from './normalize.js';

/**
 * نسخهٔ اسکیمای رکورد کاتالوگ؛ با افزایش آن رکوردهای قدیمی ذخیره‌شده در SQLite
 * در اولین اجرای آنلاین دوباره ساخته می‌شوند تا فیلدهای جدید (P/E، میانگین حجم، ...) خالی نمانند.
 */
export const CATALOG_VERSION = 2;

export function catalogEntryNeedsRefresh(entry) {
  if (!entry) return true;
  if (Number(entry.catalogVersion) !== CATALOG_VERSION) return true;
  if (!entry.lastTradeDate) return true;
  if (!Array.isArray(entry.catalogVolumes) || entry.catalogVolumes.length === 0) return true;
  if (!Array.isArray(entry.catalogCloses) || entry.catalogCloses.length === 0) return true;
  return false;
}

/**
 * آخرین وضعیت هر ابزار را از ردیف‌های GetInstrumentStateTop استخراج می‌کند.
 * (ردیف‌های متعدد برای یک insCode وجود دارد؛ جدیدترین dEven و سپس بزرگ‌ترین idn برنده است.)
 */
export function latestInstrumentStates(payload) {
  const rows = Array.isArray(payload?.instrumentState) ? payload.instrumentState : [];
  const latest = new Map();
  for (const row of rows) {
    const code = String(row?.insCode ?? '').trim();
    if (!code) continue;
    const prev = latest.get(code);
    const date = Number(row.dEven) || 0;
    const idn = Number(row.idn) || 0;
    const prevDate = Number(prev?.dEven) || 0;
    const prevIdn = Number(prev?.idn) || 0;
    if (!prev || date > prevDate || (date === prevDate && idn > prevIdn)) {
      latest.set(code, row);
    }
  }
  return latest;
}

export function isHaltedState(entry) {
  if (!entry) return false;
  const state = String(entry.cEtaval ?? '')
    .trim()
    .toUpperCase();
  const title = normalizePersianText(entry.cEtavalTitle ?? '');
  return state === 'IS' || /متوقف/.test(title);
}

/**
 * فیلتر اولیه برای کاهش درخواست‌های InstrumentInfo روی نمادهای متوقف:
 * سهام عادی معمولاً کد نمادشان رقم ندارد و به «ح» (حق تقدم) ختم نمی‌شود و نامشان با صندوق/مرابحه/... شروع نمی‌شود.
 */
export function looksLikeOrdinaryHaltedCandidate(entry) {
  const symbol = normalizeSymbol(entry?.lVal18AFC ?? '');
  const name = normalizePersianText(entry?.lVal30 ?? '');
  if (!symbol) return false;
  if (/[0-9۰-۹]/.test(symbol)) return false;
  if (/ح$/.test(symbol)) return false;
  if (/^(صندوق|ص\.|مرابحه|مشاركت|مشارکت|اجاره|سلف|اوراق|گواهي|گواهی|اختيار|اختیار|آتي|آتی|ح\.)/.test(name)) {
    return false;
  }
  return true;
}

export function isOrdinaryInstrumentInfo(info) {
  if (!info) return false;
  return isOrdinaryStock({
    yVal: info.yVal,
    flow: info.flow,
    cGrValCot: info.board ?? info.cgrValCot,
  });
}

/**
 * ساخت کارت دادهٔ نماد متوقف از متادیتای InstrumentInfo + تاریخچهٔ روزانه.
 * آخرین ردیفی که واقعاً معامله داشته (حجم یا تعداد معامله > ۰) مبنای قیمت/درصد تغییر قرار می‌گیرد؛
 * ردیف‌های صفرِ بعد از توقف (ریست سرور) نادیده گرفته می‌شوند.
 */
export function buildHaltedStockFromInfo(info, historyRows = [], meta = {}) {
  if (!isOrdinaryInstrumentInfo(info)) return null;
  const rows = Array.isArray(historyRows) ? historyRows : [];
  const actualRows = rows.filter((row) => Number(row.volume) > 0 || Number(row.trades) > 0);
  const pool = actualRows.length ? actualRows : rows.filter((row) => Number(row.close) > 0);
  if (!pool.length) return null;
  const row = pool.find((item) => item.last > 0 && item.close > 0) || pool[0];
  const priceLast = row.last > 0 ? row.last : row.close;
  const priceClose = row.close > 0 ? row.close : priceLast;
  if (!(priceLast > 0) || !(priceClose > 0)) return null;
  const epsValue = info.epsValue ?? info.estimatedEPS ?? null;
  const pe = epsValue > 0 ? priceClose / epsValue : null;
  const actualSorted = actualRows.length ? actualRows : pool;
  const catalogVolumes = actualSorted.map((item) => Number(item.volume) || 0).filter((value) => value > 0);
  const catalogCloses = actualSorted
    .slice(1)
    .map((item) => Number(item.close) || 0)
    .filter((value) => value > 0);
  return {
    insCode: String(info.insCode ?? '').trim(),
    insID: String(info.insID ?? '').trim(),
    symbol: info.symbol || normalizeSymbol(meta.symbol ?? ''),
    name: info.name || normalizePersianText(meta.name ?? ''),
    priceLast,
    priceClose,
    priceYesterday: row.yesterday > 0 ? row.yesterday : 0,
    priceFirst: priceClose,
    dayMax: row.max > 0 ? row.max : priceClose,
    dayMin: row.min > 0 ? row.min : priceClose,
    maxAllowed: info.maxAllowed ?? null,
    minAllowed: info.minAllowed ?? null,
    volume: row.volume,
    value: row.value,
    trades: row.trades,
    pe,
    eps: epsValue,
    shares: info.shares ?? null,
    sectorCode: info.sectorCode || '',
    yVal: info.yVal ?? null,
    flow: info.flow ?? null,
    board: info.board || '',
    bestLimits: [],
    queueUnavailable: true,
    halted: true,
    haltedSince: meta.haltedSince ?? null,
    haltedTitle: normalizePersianText(meta.haltedTitle ?? 'ممنوع-متوقف'),
    lastTradeDate: row.date || null,
    sectorName: info.sectorName || '',
    sectorPe: info.sectorPE ?? null,
    sectorPeEstimated: false,
    catalogVolumes,
    catalogCloses,
    catalogVersion: CATALOG_VERSION,
  };
}

/**
 * میانگین حجم از تاریخچهٔ ثبت‌شدهٔ نماد متوقف (ردیف صفر = آخرین جلسهٔ معاملاتی؛
 * میانگین روی جلسات قبل از آن مثل رفتار میانگین حجم سهام فعال محاسبه می‌شود).
 */
export function catalogVolumeStat(stock, days = 20) {
  const volumes = Array.isArray(stock?.catalogVolumes) ? stock.catalogVolumes : null;
  if (!volumes || volumes.length < 2) return null;
  const limit = Math.max(1, Math.floor(Number(days) || 20));
  const previous = volumes.slice(1, 1 + limit).filter((value) => Number(value) > 0);
  if (!previous.length) return null;
  const avgVolume = previous.reduce((sum, value) => sum + Number(value), 0) / previous.length;
  return avgVolume > 0 ? { avgVolume, days: previous.length } : null;
}

/**
 * نسخهٔ سبک و قابل ذخیرهٔ کاتالوگ از یک سهم (بدون صف/سفارش‌ها).
 */
export function compactCatalogStock(stock) {
  if (!stock?.insCode) return null;
  return {
    insCode: String(stock.insCode),
    insID: String(stock.insID ?? ''),
    symbol: stock.symbol || '',
    name: stock.name || '',
    priceLast: Number(stock.priceLast) || 0,
    priceClose: Number(stock.priceClose) || 0,
    priceYesterday: Number(stock.priceYesterday) || 0,
    priceFirst: Number(stock.priceFirst) || 0,
    dayMax: Number(stock.dayMax) || 0,
    dayMin: Number(stock.dayMin) || 0,
    maxAllowed: stock.maxAllowed ?? null,
    minAllowed: stock.minAllowed ?? null,
    volume: Number(stock.volume) || 0,
    value: Number(stock.value) || 0,
    trades: Number(stock.trades) || 0,
    pe: stock.pe ?? null,
    eps: stock.eps ?? null,
    shares: stock.shares ?? null,
    sectorCode: stock.sectorCode || '',
    yVal: stock.yVal ?? null,
    flow: stock.flow ?? null,
    board: stock.board || '',
    bestLimits: [],
    queueUnavailable: Boolean(stock.queueUnavailable),
    halted: Boolean(stock.halted),
    haltedSince: stock.haltedSince ?? null,
    haltedTitle: stock.haltedTitle || '',
    lastTradeDate: stock.lastTradeDate ?? null,
    sectorName: stock.sectorName || '',
    sectorPe: stock.sectorPe ?? null,
    sectorPeEstimated: Boolean(stock.sectorPeEstimated),
    catalogVolumes: Array.isArray(stock.catalogVolumes) ? stock.catalogVolumes.slice(0, 180) : [],
    catalogCloses: Array.isArray(stock.catalogCloses) ? stock.catalogCloses.slice(0, 180) : [],
    catalogVersion: CATALOG_VERSION,
  };
}

/**
 * نمادهای متوقفِ کاتالوگ را که در اسنپ‌شات/فایل فعلیِ سهام فعال نیستند برمی‌گرداند.
 * اگر سهم دوباره فعال شود و در لیست فعال باشد، نسخهٔ فعال مقدم است.
 */
export function selectHaltedCatalogExtras(catalog, activeStocks = [], options = {}) {
  const activeCodes = new Set(activeStocks.map((stock) => String(stock.insCode)));
  const watchCodes = options.watchCodes || new Set();
  const watchSymbols = options.watchSymbols || new Set();
  const extras = [];
  for (const [code, entry] of catalog || []) {
    if (activeCodes.has(code)) continue;
    const watched = watchCodes.has(code) || watchSymbols.has(normalizeSymbol(entry?.symbol ?? ''));
    if (!entry?.halted && !watched) continue;
    extras.push({
      ...entry,
      halted: true,
      haltedTitle: entry.haltedTitle || 'متوقف/بدون دادهٔ جاری',
      queueUnavailable: true,
      bestLimits: [],
    });
  }
  return extras;
}
