import { APP_INFO } from '../config.js';
import { formatDateTimeFa, formatNumber, formatTradeDate } from '../utils/format.js';

function storageLabel(mode) {
  if (mode === 'opfs') return 'OPFS (فایل خصوصی مرورگر)';
  if (mode === 'indexeddb') return 'IndexedDB';
  return 'نامشخص';
}

export async function collectSwStatus({
  navigatorRef = globalThis.navigator,
  cachesRef = globalThis.caches,
} = {}) {
  const result = {
    supported: Boolean(navigatorRef?.serviceWorker),
    active: false,
    waiting: false,
    installing: false,
    controller: false,
    cacheVersion: null,
    cacheNames: [],
  };
  if (!result.supported) return result;
  try {
    const registration = await navigatorRef.serviceWorker.getRegistration?.();
    result.active = Boolean(registration?.active);
    result.waiting = Boolean(registration?.waiting);
    result.installing = Boolean(registration?.installing);
    result.controller = Boolean(navigatorRef.serviceWorker.controller);
  } catch {
    // ignore registration errors
  }
  try {
    const names = cachesRef ? await cachesRef.keys() : [];
    result.cacheNames = Array.isArray(names) ? names : [];
    const swCache = result.cacheNames.find((name) => name.startsWith('bourse-pwa-'));
    result.cacheVersion = swCache ? swCache.replace('bourse-pwa-', '') : null;
  } catch {
    // ignore cache access errors
  }
  return result;
}

/**
 * خلاصهٔ تشخیص قابل نمایش و کپی؛ هیچ دادهٔ حساسی (توکن/کلید) ندارد.
 */
export function buildDiagnosticsSummary({
  state,
  repoDiagnostics = null,
  sw = null,
  appVersion = APP_INFO.version,
  now = new Date(),
}) {
  const tables = repoDiagnostics?.tables || {};
  const haltedCount = Array.isArray(state.stocks) ? state.stocks.filter((stock) => stock.halted).length : 0;
  const sourceLabel =
    state.sessionInfo?.source === 'live'
      ? 'زنده'
      : state.sessionInfo?.source === 'closing_info'
        ? 'اطلاعات پایانی تک‌نمادها'
        : state.sessionInfo?.source === 'daily'
          ? 'فایل رسمی روزانه'
          : 'نامشخص';
  const tradeDate = state.sessionInfo?.tradeDate || null;
  const lastSuccess = [
    state.snapshotFetchedAt ? `بازار: ${formatDateTimeFa(state.snapshotFetchedAt)}` : null,
    state.catalogMeta?.scannedAt ? `کاتالوگ: ${formatDateTimeFa(state.catalogMeta.scannedAt)}` : null,
    state.volumeMeta?.builtAt ? `حجم: ${formatDateTimeFa(state.volumeMeta.builtAt)}` : null,
    state.tradingDatesUpdatedAt ? `تاریخ‌ها: ${formatDateTimeFa(state.tradingDatesUpdatedAt)}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
  const errors = [
    state.marketError ? `بازار: ${state.marketError}` : null,
    state.derivedErrors?.watchlist ? `واچ‌لیست: ${state.derivedErrors.watchlist}` : null,
    state.derivedErrors?.sectors ? `صنایع: ${state.derivedErrors.sectors}` : null,
    state.derivedErrors?.volumes ? `حجم: ${state.derivedErrors.volumes}` : null,
    state.lastInternalError
      ? `داخلی (${state.lastInternalError.at}): ${state.lastInternalError.message}`
      : null,
  ]
    .filter(Boolean)
    .join(' | ');
  const swLabel = sw?.supported
    ? `${sw.active ? 'فعال' : 'ثبت‌نشده'}${sw.waiting ? ' — نسخهٔ جدید در انتظار' : ''}${sw.controller ? ' — کنترلر فعال' : ''}`
    : 'پشتیبانی‌نشده';
  const storageDetail = `${storageLabel(state.storage)}${
    repoDiagnostics?.sizeBytes ? ` (${formatNumber(Math.round(repoDiagnostics.sizeBytes / 1024))} KB)` : ''
  }`;
  const rows = [
    { label: 'نسخهٔ برنامه', value: String(appVersion) },
    { label: 'طرح پایگاه داده', value: `v${repoDiagnostics?.schemaVersion ?? '—'}` },
    { label: 'نسخهٔ SQLite', value: state.sqliteVersion || '—' },
    { label: 'حافظهٔ محلی', value: state.storage ? storageDetail : 'آماده نشده' },
    { label: 'Service Worker', value: swLabel },
    { label: 'نسخهٔ کش برنامه', value: sw?.cacheVersion || '—' },
    { label: 'منبع جلسه', value: sourceLabel },
    { label: 'تاریخ جلسه', value: tradeDate ? formatTradeDate(tradeDate) : '—' },
    {
      label: 'واچ‌لیست / کاتالوگ',
      value: `${formatNumber(state.watchlist?.length ?? 0)} سهم / ${formatNumber(state.instrumentCatalog?.size ?? 0)} نماد (${formatNumber(haltedCount)} متوقف)`,
    },
    {
      label: 'ردیف‌های صف / حجم روزانه',
      value: `${formatNumber(tables.queue_daily_history ?? 0)} / ${formatNumber(tables.daily_volume ?? 0)}`,
    },
    { label: 'آخرین موفقیت‌ها', value: lastSuccess || '—' },
    { label: 'خطاهای فعلی', value: errors || 'خطایی ثبت نشده' },
  ];
  return {
    generatedAt: now instanceof Date ? now.toISOString() : String(now),
    appVersion: String(appVersion),
    schemaVersion: repoDiagnostics?.schemaVersion ?? null,
    sqliteVersion: state.sqliteVersion || '',
    storage: state.storage || '',
    dbSizeBytes: repoDiagnostics?.sizeBytes ?? null,
    tableCounts: tables,
    sw: sw || null,
    session: {
      source: state.sessionInfo?.source ?? null,
      tradeDate,
      isLive: Boolean(state.sessionInfo?.isLive),
      isStale: Boolean(state.sessionInfo?.isStale),
      closingInfoCount: state.sessionInfo?.closingInfo?.count ?? 0,
    },
    watchlistCount: state.watchlist?.length ?? 0,
    catalogCount: state.instrumentCatalog?.size ?? 0,
    haltedCount,
    queueRows: tables.queue_daily_history ?? 0,
    dailyVolumeRows: tables.daily_volume ?? 0,
    rows,
  };
}

export function formatDiagnosticsText(summary) {
  if (!summary) return '';
  const lines = [
    'تشخیص گزارش‌گر بورس',
    `زمان: ${summary.generatedAt || '—'}`,
    ...(summary.rows || []).map((row) => `${row.label}: ${row.value}`),
  ];
  return lines.join('\n');
}

export async function collectDiagnosticsSummary(state) {
  let repoDiagnostics = null;
  try {
    repoDiagnostics = await state.repo?.getDiagnostics?.();
  } catch {
    repoDiagnostics = null;
  }
  const sw = await collectSwStatus();
  return buildDiagnosticsSummary({ state, repoDiagnostics, sw });
}
