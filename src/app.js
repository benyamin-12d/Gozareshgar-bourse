import wasmUrl from 'wa-sqlite/dist/wa-sqlite-async.wasm?url';
import { api, queueBackfillUrls, testDirectConnection, toPersianErrorMessage } from './api.js';
import { createBackfillRpcHost } from './workers/backfillRpcHost.js';
import {
  RADAR_FILTERS,
  RADAR_SORT_MAP,
  RULE_DEFAULTS,
  SETTING_PARAM_MAP,
  createRadarDraft,
  defaultSettings,
  normalizeSettingValue,
} from './conditions/registry.js';
import { evaluateWatchlistReport } from './conditions/engine.js';
import { DbClient } from './db/client.js';
import { Repository } from './db/repository.js';
import {
  canRequestDailyHistory,
  getTehranCompact,
  isSameTehranDay,
  resolveMarketStatus,
} from './domain/marketTime.js';
import { buildSectorPeFallback, detectQueue, enrichStock, getBasisPrice } from './domain/metrics.js';
import {
  CATALOG_VERSION,
  buildHaltedStockFromInfo,
  catalogEntryNeedsRefresh,
  catalogVolumeStat,
  compactCatalogStock,
  isHaltedState,
  isOrdinaryInstrumentInfo,
  latestInstrumentStates,
  looksLikeOrdinaryHaltedCandidate,
  selectHaltedCatalogExtras,
} from './domain/catalog.js';
import {
  assessDailyCompleteness,
  buildDailySessionStocks,
  collectSessionCloses,
  resolveSessionTargetDate as resolveTargetSessionDate,
  selectSessionDisplay,
} from './domain/session.js';
import {
  extractDailyVolumes,
  extractTradingDates,
  normalizeClientHistory,
  normalizeClientToday,
  normalizeDailySessionRows,
  normalizeIndexOverview,
  normalizeClosingInfoStock,
  normalizeInstrumentInfo,
  normalizeMarketWatch,
  normalizePriceHistory,
  normalizeSymbol,
} from './domain/normalize.js';
import { buildQueueWindowDates } from './domain/queueHistory.js';
import { rankVolumeHistoryDates } from './domain/volumeHistory.js';
import { formatNumber, normalizeSearchText, parseNumberInput, parseOptionalNumber } from './utils/format.js';
import { esc } from './utils/html.js';
import { renderBottomNav, renderHeader as headerTemplate, renderJobStatus, NAV_ITEMS } from './ui/chrome.js';
import { renderDailyView, renderQueueHistoryControl } from './ui/dailyView.js';
import { renderRadarSearchResult, renderRadarSearchSuggestions, renderRadarView } from './ui/radarView.js';
import { renderManageView } from './ui/manageView.js';
import { renderConditionsView } from './ui/conditionsView.js';
import { renderModalOverlay, renderSheetOverlay } from './ui/overlays.js';

const RADAR_PAGE_SIZE = 40;
const MAX_PRICE_HISTORY_ROWS = 120;

const state = {
  db: null,
  repo: null,
  ready: false,
  fatalError: null,
  storage: '',
  sqliteVersion: '',
  view: 'daily',
  settings: defaultSettings(),
  toggles: { ...RULE_DEFAULTS },
  watchlist: [],
  stocks: [],
  stocksByIns: new Map(),
  stocksBySymbol: new Map(),
  totalInstruments: 0,
  snapshotFetchedAt: null,
  snapshotFromCache: false,
  liveSession: null,
  dailySession: null,
  closingSession: null,
  dailyRetry: null,
  sessionInfo: null,
  metadataStocks: null,
  activeDisplay: null,
  instrumentCatalog: new Map(),
  catalogMeta: { scannedAt: null, updatedAt: null, version: null },
  catalogDirty: false,
  catalogPersistTimer: null,
  catalogForcePending: false,
  watchlistRecheckPending: false,
  marketIndex: null,
  marketStatus: null,
  liveOpen: false,
  lastStatusCheckAt: 0,
  lastDailyAttemptDate: null,
  lastDailyAttemptAt: 0,
  insCodeByInsID: new Map(),
  tradingDates: [],
  tradingDatesUpdatedAt: null,
  tradingDatesAttemptedAt: 0,
  sectorCache: new Map(),
  instrumentInfo: new Map(),
  flowCache: new Map(),
  priceCache: new Map(),
  queueStats: new Map(),
  queueCoverage: new Map(),
  queueBackfill: null,
  queueBackfillWorker: null,
  queueBackfillChain: Promise.resolve(),
  volumeMap: new Map(),
  closeMap: new Map(),
  volumeMeta: null,
  pendingVolumeMinDays: 0,
  volumeBuild: { running: false, done: 0, total: 0, error: null },
  volumeFailedAt: 0,
  sectorRefresh: { running: false, done: 0, total: 0, error: null },
  watchlistJob: { running: false, done: 0, total: 0, message: '', error: null },
  jobs: {
    market: null,
    watchlist: null,
    sectors: null,
    volumes: null,
    tradingDates: null,
    statusCheck: null,
    catalog: null,
    dailyRetry: null,
  },
  sectorAttempted: new Set(),
  marketLoading: false,
  marketError: null,
  offline: typeof navigator !== 'undefined' && navigator.onLine === false,
  lastMarketAttemptAt: 0,
  lastHeaderPaint: 0,
  report: null,
  radarBase: [],
  radarDirty: true,
  radarState: { filters: null, sort: null, visibleCount: RADAR_PAGE_SIZE },
  radarSearch: { query: '', selectedInsCode: null },
  radarDraft: null,
  pendingViewRender: false,
  viewRenderRaf: null,
  catalogBackoffUntil: 0,
  watchlistBackoffUntil: 0,
  derivedErrors: { watchlist: null, sectors: null, volumes: null },
  ui: { modal: null, sheet: null, diag: { status: 'idle', result: null }, alertGroupOverrides: new Map() },
  standalone: false,
  now: new Date(),
  lastStatusCode: null,
  timer: null,
  toastTimer: null,
};

const TEST_HOOKS_ENABLED = Boolean(import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === '1');

if (typeof window !== 'undefined' && TEST_HOOKS_ENABLED) {
  // فقط در توسعه یا build تستی؛ build تولیدی این بلوک را حذف می‌کند.
  window.__bourseTest = {
    get state() {
      return state;
    },
  };
}

function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function isFreshToday(isoDate) {
  if (!isoDate) return false;
  return isSameTehranDay(isoDate, state.now);
}

function storageErrorMessage(error) {
  const raw = error?.message || '';
  if (/quota|storage|space|sqlite_full|disk|full/i.test(raw)) {
    return 'ذخیره‌سازی محلی ناموفق بود؛ فضای مرورگر تمام شده یا در حالت مرور خصوصی (به‌ویژه در iOS) در دسترس نیست.';
  }
  return raw ? `خطا در ذخیره‌سازی محلی: ${raw}` : 'خطا در ذخیره‌سازی محلی رخ داد.';
}

async function runPool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

function setStocks(stocks) {
  state.stocks = stocks;
  state.stocksByIns = new Map(stocks.map((stock) => [String(stock.insCode), stock]));
  state.stocksBySymbol = new Map(stocks.map((stock) => [normalizeSymbol(stock.symbol), stock]));
  const byInsId = new Map();
  for (const stock of stocks) {
    if (stock.insID) byInsId.set(String(stock.insID), String(stock.insCode));
  }
  state.insCodeByInsID = byInsId;
}

function resolveStock(row) {
  if (!row) return null;
  if (row.ins_code) {
    const byCode = state.stocksByIns.get(String(row.ins_code));
    if (byCode) return byCode;
  }
  return state.stocksBySymbol.get(normalizeSymbol(row.symbol)) || null;
}

function getSessionDate() {
  return (
    state.sessionInfo?.tradeDate ||
    state.marketIndex?.tradeDate ||
    state.tradingDates[0] ||
    getTehranCompact(state.now)
  );
}

function resolveWatchlistInsCode(row, stocks = state.stocks) {
  if (!row) return '';
  if (row.ins_code) return String(row.ins_code);
  const symbol = normalizeSymbol(row.symbol || '');
  if (!symbol) return '';
  const listed = (stocks || []).find((stock) => normalizeSymbol(stock.symbol) === symbol);
  if (listed) return String(listed.insCode);
  const known = state.stocksBySymbol.get(symbol);
  if (known) return String(known.insCode);
  return '';
}

function getServerTradeDate() {
  const fromSession = Number(state.sessionInfo?.tradeDate);
  if (fromSession > 0) return fromSession;
  const fromOverview = Number(state.marketIndex?.tradeDate);
  if (fromOverview > 0) return fromOverview;
  const fromDates = Number(state.tradingDates[0]);
  return fromDates > 0 ? fromDates : null;
}

function fallbackLocalStatus(now = state.now) {
  return resolveMarketStatus({ overview: null, now });
}

async function saveInstrumentCatalog() {
  if (!state.repo) return;
  const updatedAt = new Date().toISOString();
  const payload = {
    items: [...state.instrumentCatalog.values()],
    scannedAt: state.catalogMeta?.scannedAt || null,
    updatedAt,
    version: CATALOG_VERSION,
  };
  await state.repo.setSnapshot('instrument_catalog', payload);
  state.catalogMeta = { ...state.catalogMeta, updatedAt, version: CATALOG_VERSION };
  state.catalogDirty = false;
}

function scheduleCatalogPersist() {
  if (state.catalogPersistTimer) return;
  state.catalogPersistTimer = setTimeout(() => {
    state.catalogPersistTimer = null;
    saveInstrumentCatalog().catch(() => {});
  }, 4000);
}

function mergeStocksIntoCatalog(stocks) {
  if (!Array.isArray(stocks) || stocks.length === 0) return false;
  let changed = false;
  const watchCodes = new Set(
    state.watchlist.filter((row) => row.ins_code).map((row) => String(row.ins_code)),
  );
  const watchSymbols = new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
  for (const stock of stocks) {
    if (!stock?.insCode || !stock.symbol) continue;
    const code = String(stock.insCode);
    const prev = state.instrumentCatalog.get(code);
    const watched = watchCodes.has(code) || watchSymbols.has(normalizeSymbol(stock.symbol));
    if (
      prev &&
      !prev.halted &&
      !watched &&
      prev.symbol === stock.symbol &&
      prev.name === stock.name &&
      String(prev.insID ?? '') === String(stock.insID ?? '')
    ) {
      // متادیتای نماد فعال تغییر نکرده؛ نیازی به ساخت/نوشتن مجدد رکورد کاتالوگ نیست.
      continue;
    }
    const entry = compactCatalogStock({
      ...stock,
      halted: Boolean(stock.halted),
      haltedSince: stock.halted ? (stock.haltedSince ?? null) : null,
      haltedTitle: stock.halted ? stock.haltedTitle || 'ممنوع-متوقف' : '',
      lastTradeDate: stock.halted ? (stock.lastTradeDate ?? null) : null,
      queueUnavailable: stock.halted ? true : Boolean(stock.queueUnavailable),
    });
    if (!entry) continue;
    if (
      !prev ||
      prev.symbol !== entry.symbol ||
      prev.name !== entry.name ||
      prev.insID !== entry.insID ||
      Boolean(prev.halted) !== Boolean(entry.halted)
    ) {
      changed = true;
    }
    state.instrumentCatalog.set(code, entry);
  }
  if (changed) {
    state.catalogDirty = true;
    scheduleCatalogPersist();
  }
  return changed;
}

function stocksWithHaltedCatalog(activeStocks) {
  const watchCodes = new Set(
    state.watchlist.filter((row) => row.ins_code).map((row) => String(row.ins_code)),
  );
  const watchSymbols = new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
  const extras = selectHaltedCatalogExtras(state.instrumentCatalog, activeStocks, {
    watchCodes,
    watchSymbols,
  });
  return extras.length ? [...activeStocks, ...extras] : activeStocks;
}

function applyDisplaySession(display) {
  if (!display || !Array.isArray(display.stocks) || display.stocks.length === 0) return false;
  state.activeDisplay = display;
  const activeStocks = display.stocks;
  mergeStocksIntoCatalog(activeStocks);
  let displayStocks = stocksWithHaltedCatalog(activeStocks);

  let closingApplied = null;
  const closing = state.closingSession;
  const closingDate = Number(closing?.tradeDate);
  const displayDate = Number(display.tradeDate) || 0;
  const officialForClosing =
    isCompleteDailySession(state.dailySession) && Number(state.dailySession.tradeDate) === closingDate;
  if (
    closing &&
    Array.isArray(closing.stocks) &&
    closing.stocks.length > 0 &&
    closingDate > 0 &&
    (!displayDate || closingDate >= displayDate) &&
    !officialForClosing &&
    !display.isLive
  ) {
    const list = [...displayStocks];
    const indexByCode = new Map(list.map((stock, index) => [String(stock.insCode), index]));
    const closingByCode = new Map(closing.stocks.map((stock) => [String(stock.insCode), stock]));
    const sameDate = closingDate === displayDate;
    let appliedCount = 0;
    for (const row of state.watchlist) {
      const code = resolveWatchlistInsCode(row, list);
      if (!code) continue;
      const entry = closingByCode.get(code);
      if (!entry) continue;
      const base = indexByCode.has(code) ? list[indexByCode.get(code)] : state.stocksByIns.get(code) || null;
      if (base?.halted) continue;
      const merged = {
        ...entry,
        ...(base
          ? {
              insID: base.insID || entry.insID || '',
              symbol: base.symbol || entry.symbol || '',
              name: base.name || entry.name || '',
              sectorCode: base.sectorCode || entry.sectorCode || '',
              pe: base.pe ?? entry.pe ?? null,
              eps: base.eps ?? entry.eps ?? null,
              shares: base.shares ?? entry.shares ?? null,
              yVal: base.yVal ?? entry.yVal ?? null,
              flow: base.flow ?? entry.flow ?? null,
              board: base.board || entry.board || '',
            }
          : {}),
        priceLast: entry.priceLast,
        priceClose: entry.priceClose,
        priceYesterday: entry.priceYesterday,
        priceFirst: entry.priceFirst,
        dayMax: entry.dayMax,
        dayMin: entry.dayMin,
        volume: entry.volume,
        value: entry.value,
        trades: entry.trades,
        bestLimits: sameDate && Array.isArray(base?.bestLimits) ? base.bestLimits : [],
        maxAllowed: sameDate
          ? (base?.maxAllowed ?? entry.maxAllowed ?? null)
          : (entry.maxAllowed ?? base?.maxAllowed ?? null),
        minAllowed: sameDate
          ? (base?.minAllowed ?? entry.minAllowed ?? null)
          : (entry.minAllowed ?? base?.minAllowed ?? null),
        queueUnavailable: sameDate && base ? Boolean(base.queueUnavailable) : true,
        closingInfoApplied: true,
        closingInfoDate: closingDate,
      };
      if (indexByCode.has(code)) list[indexByCode.get(code)] = merged;
      else {
        indexByCode.set(code, list.length);
        list.push(merged);
      }
      appliedCount += 1;
    }
    if (appliedCount > 0) {
      displayStocks = list;
      closingApplied = {
        date: closingDate,
        fetchedAt: closing.fetchedAt || null,
        count: appliedCount,
        baseDate: displayDate || null,
        baseSource: display.source || null,
        sameDate,
      };
    }
  }

  setStocks(displayStocks);
  state.totalInstruments = display.totalInstruments ?? activeStocks.length;
  const effectiveClosing = Boolean(closingApplied && !closingApplied.sameDate);
  state.snapshotFetchedAt =
    closingApplied?.fetchedAt ||
    (display.source === 'daily'
      ? display.fetchedAt || display.capturedAt || null
      : display.capturedAt || display.fetchedAt || null);
  state.snapshotFromCache = !display.isLive;
  state.sessionInfo = {
    tradeDate: effectiveClosing ? closingApplied.date : display.tradeDate,
    source: effectiveClosing ? 'closing_info' : display.source,
    isLive: display.isLive,
    isPartial: effectiveClosing ? false : display.isPartial,
    isStale: effectiveClosing ? false : display.isStale,
    capturedAt: display.capturedAt || null,
    fetchedAt: closingApplied?.fetchedAt || display.fetchedAt || null,
    queueCapturedAt: closingApplied && !closingApplied.sameDate ? null : display.queueCapturedAt || null,
    hasQueue: closingApplied && !closingApplied.sameDate ? false : Boolean(display.hasQueue),
    closingInfo: closingApplied,
  };
  return true;
}

function getSessionCloses(insCode) {
  const byDate = state.closeMap.get(String(insCode));
  if (!byDate) return null;
  const closes = collectSessionCloses({
    dates: state.tradingDates,
    closesByDate: byDate,
    refDate: getSessionDate(),
  });
  return closes.length > 0 ? closes : null;
}

function getQueueWindow(sessionDate = getSessionDate()) {
  const days = Math.max(1, Math.floor(Number(state.settings.queue_history_days) || 30));
  const dates = buildQueueWindowDates(state.tradingDates, sessionDate, days);
  const startDate = dates.length ? Number(dates[dates.length - 1]) : null;
  return { dates, days, startDate, total: dates.length };
}

function queueStatsKey(insCode, side, sessionDate, startDate) {
  return `${insCode}|${side}|${sessionDate}|${state.settings.queue_history_days}|${startDate ?? ''}`;
}

async function loadLocalState() {
  const repo = state.repo;
  const [
    settings,
    toggles,
    watchlist,
    liveSnapshot,
    dailySnapshot,
    legacySnapshot,
    indexSnapshot,
    datesSnapshot,
    sectorCache,
    instrumentInfo,
    flowCache,
    priceCache,
    volumeMetaSnapshot,
    catalogSnapshot,
    closingSnapshot,
  ] = await Promise.all([
    repo.getSettings(),
    repo.getRuleToggles(),
    repo.getWatchlist(),
    repo.getSnapshot('live_session_snapshot'),
    repo.getSnapshot('daily_session_snapshot'),
    repo.getSnapshot('market_snapshot'),
    repo.getSnapshot('market_index'),
    repo.getSnapshot('trading_dates'),
    repo.getSectorCache(),
    repo.getInstrumentInfoCache(),
    repo.getAllFlowCache(),
    repo.getAllPriceHistoryCache(),
    repo.getSnapshot('volume_history_meta'),
    repo.getSnapshot('instrument_catalog'),
    repo.getSnapshot('closing_session_snapshot'),
  ]);

  state.settings = settings;
  state.toggles = toggles;
  state.watchlist = watchlist;
  state.sectorCache = sectorCache;
  state.instrumentInfo = instrumentInfo;
  state.flowCache = flowCache;
  state.priceCache = priceCache;
  state.volumeMeta = volumeMetaSnapshot.data || null;
  state.marketIndex = indexSnapshot.data || null;
  if (Array.isArray(datesSnapshot.data?.dates)) {
    state.tradingDates = datesSnapshot.data.dates;
    state.tradingDatesUpdatedAt = datesSnapshot.updatedAt;
  }
  state.marketStatus = fallbackLocalStatus();

  if (Array.isArray(catalogSnapshot.data?.items)) {
    for (const entry of catalogSnapshot.data.items) {
      if (entry?.insCode) state.instrumentCatalog.set(String(entry.insCode), entry);
    }
    state.catalogMeta = {
      scannedAt: catalogSnapshot.data.scannedAt || null,
      updatedAt: catalogSnapshot.data.updatedAt || catalogSnapshot.updatedAt || null,
      version: Number(catalogSnapshot.data.version) || null,
    };
  }

  if (liveSnapshot.data && Array.isArray(liveSnapshot.data.stocks) && liveSnapshot.data.stocks.length > 0) {
    state.liveSession = liveSnapshot.data;
  }
  if (
    dailySnapshot.data &&
    Array.isArray(dailySnapshot.data.stocks) &&
    dailySnapshot.data.stocks.length > 0
  ) {
    state.dailySession = dailySnapshot.data;
  }
  if (
    closingSnapshot.data &&
    Array.isArray(closingSnapshot.data.stocks) &&
    closingSnapshot.data.stocks.length > 0
  ) {
    state.closingSession = closingSnapshot.data;
  }
  if (!state.liveSession && legacySnapshot.data && Array.isArray(legacySnapshot.data.stocks)) {
    const inferredDate =
      Number(indexSnapshot.data?.tradeDate) || Number(datesSnapshot.data?.dates?.[0]) || null;
    state.liveSession = {
      tradeDate: inferredDate,
      capturedAt: legacySnapshot.data.fetchedAt || legacySnapshot.updatedAt,
      fetchedAt: legacySnapshot.data.fetchedAt || legacySnapshot.updatedAt,
      stocks: legacySnapshot.data.stocks,
      totalInstruments: legacySnapshot.data.totalInstruments ?? legacySnapshot.data.stocks.length,
      legacy: true,
    };
  }
  const initialDisplay = selectSessionDisplay({
    isOpen: false,
    serverTradeDate: null,
    liveSession: state.liveSession,
    dailySession: state.dailySession,
  });
  if (initialDisplay) applyDisplaySession(initialDisplay);

  state.volumeMap = await repo.getVolumeMap(state.settings.volume_avg_days);
  state.closeMap = await repo.getDailyCloseMap();
  await resolveWatchlistIdentity();
  await loadDerivedData();
  recomputeAll();
}

async function resolveWatchlistIdentity() {
  for (const row of state.watchlist) {
    const stock = resolveStock(row);
    if (!stock) continue;
    if (row.ins_code !== stock.insCode || row.name !== stock.name) {
      row.ins_code = stock.insCode;
      row.name = stock.name;
      await state.repo.updateWatchlistIdentity(row.id, { insCode: stock.insCode, name: stock.name });
    }
  }
}

async function loadDerivedData() {
  state.queueStats.clear();
  state.queueCoverage.clear();
  const sessionDate = getSessionDate();
  const window = getQueueWindow(sessionDate);
  for (const row of state.watchlist) {
    const stock = resolveStock(row);
    if (!stock) continue;
    const code = String(stock.insCode);
    if (window.total > 0) {
      const cachedDates = await state.repo.getQueueCachedDates(code, window.startDate, sessionDate);
      let cached = 0;
      for (const date of window.dates) {
        if (cachedDates.has(Number(date))) cached += 1;
      }
      state.queueCoverage.set(code, {
        total: window.total,
        cached,
        missing: window.total - cached,
      });
    } else {
      state.queueCoverage.set(code, { total: 0, cached: 0, missing: 0 });
    }
    const info = state.instrumentInfo.get(stock.insCode) || null;
    const queue = detectQueue(stock, info);
    if (!queue.active) continue;
    if (window.total === 0 || window.startDate === null) {
      state.queueStats.set(queueStatsKey(code, queue.side, sessionDate, null), { avgVolume: 0, count: 0 });
      continue;
    }
    const key = queueStatsKey(code, queue.side, sessionDate, window.startDate);
    const stats = await state.repo.getQueueStats(code, queue.side, sessionDate, window.startDate);
    state.queueStats.set(key, stats);
  }
}

function resolveVolumeStat(stock) {
  const stored = state.volumeMap.get(String(stock.insCode)) || null;
  if (stored && stored.avgVolume > 0) return stored;
  return catalogVolumeStat(stock, state.settings.volume_avg_days) || null;
}

function resolveSessionCloses(stock) {
  const stored = getSessionCloses(stock.insCode);
  if (stored && stored.length) return stored;
  return Array.isArray(stock.catalogCloses) && stock.catalogCloses.length ? stock.catalogCloses : null;
}

function recomputeReport() {
  const fallbackMap = buildSectorPeFallback(state.stocks);
  const sessionDate = getSessionDate();
  const queueWindow = getQueueWindow(sessionDate);
  const items = state.watchlist.map((watchlistRow) => {
    const stock = resolveStock(watchlistRow);
    if (!stock) return { watchlistRow, stock: null };
    const info = state.instrumentInfo.get(stock.insCode) || null;
    const sectorCode = String(info?.sectorCode || stock.sectorCode || '');
    const sectorEntry = state.sectorCache.get(sectorCode) || null;
    const sectorFallback = fallbackMap.get(sectorCode) || null;
    const volumeStat = resolveVolumeStat(stock);
    const priceHistory = state.priceCache.get(stock.insCode)?.rows || null;
    const flowRecords = state.flowCache.get(stock.insCode)?.records || null;
    const queue = detectQueue(stock, info);
    const queueStats = queue.active
      ? state.queueStats.get(queueStatsKey(stock.insCode, queue.side, sessionDate, queueWindow.startDate)) ||
        null
      : null;
    const enriched = enrichStock(stock, {
      info,
      sectorEntry,
      sectorFallback,
      volumeStat,
      priceHistory,
      sessionCloses: resolveSessionCloses(stock),
      flowRecords,
      settings: state.settings,
      queueStats,
      queueCoverage: queue.active ? state.queueCoverage.get(String(stock.insCode)) || null : null,
    });
    return { watchlistRow, stock: enriched };
  });
  state.report = evaluateWatchlistReport({ items, settings: state.settings, toggles: state.toggles });
}

function recomputeRadar() {
  const fallbackMap = buildSectorPeFallback(state.stocks);
  state.radarBase = state.stocks.map((stock) => {
    const info = state.instrumentInfo.get(stock.insCode) || null;
    const sectorCode = String(info?.sectorCode || stock.sectorCode || '');
    return enrichStock(stock, {
      info,
      sectorEntry: state.sectorCache.get(sectorCode) || null,
      sectorFallback: fallbackMap.get(sectorCode) || null,
      volumeStat: resolveVolumeStat(stock),
      sessionCloses: resolveSessionCloses(stock),
      settings: state.settings,
    });
  });
  state.radarDirty = false;
}

function recomputeAll() {
  recomputeReport();
  state.radarDirty = true;
  // رادار فقط وقتی فعال/دیده می‌شود محاسبه می‌شود؛ در بارگذاری اول یا وقتی لیست پایه خالی است یک‌بار ساخته می‌شود.
  if (state.view === 'radar' || !Array.isArray(state.radarBase) || state.radarBase.length === 0) {
    recomputeRadar();
  }
}

function renderShell() {
  const app = document.getElementById('app');
  app.innerHTML = `
    <header class="app-header" id="app-header"></header>
    <main class="app-main" id="view-root" tabindex="-1"></main>
    <nav class="bottom-nav" id="bottom-nav" aria-label="ناوبری اصلی"></nav>
    <div id="modal-root"></div>
    <div id="sheet-root"></div>
    <div id="toast-root" class="toast-root" aria-live="polite"></div>
  `;
}

function renderHeader() {
  const el = document.getElementById('app-header');
  if (el) el.innerHTML = headerTemplate(state);
}

function renderNav() {
  const el = document.getElementById('bottom-nav');
  if (el) el.innerHTML = renderBottomNav(state);
}

function hasOpenOverlay() {
  return Boolean(state.ui.modal || state.ui.sheet);
}

function ensureRadarReady() {
  if (state.radarDirty || !Array.isArray(state.radarBase) || state.radarBase.length === 0) {
    recomputeRadar();
    state.radarDirty = false;
  }
}

function renderCurrentView() {
  state.pendingViewRender = false;
  if (state.viewRenderRaf) {
    cancelAnimationFrame(state.viewRenderRaf);
    state.viewRenderRaf = null;
  }
  const root = document.getElementById('view-root');
  if (!root) return;
  let html = '';
  if (state.view === 'daily') html = renderDailyView(state);
  else if (state.view === 'radar') {
    ensureRadarReady();
    html = renderRadarView(state);
  } else if (state.view === 'manage') html = renderManageView(state);
  else html = renderConditionsView(state);
  root.innerHTML = html;
}

function requestViewRender() {
  if (!state.ready || !['daily', 'radar'].includes(state.view)) return;
  if (hasOpenOverlay()) {
    state.pendingViewRender = true;
    return;
  }
  if (state.viewRenderRaf) return;
  state.viewRenderRaf = requestAnimationFrame(() => {
    state.viewRenderRaf = null;
    if (!state.ready) return;
    if (hasOpenOverlay()) {
      state.pendingViewRender = true;
      return;
    }
    if (state.view === 'daily' || state.view === 'radar') renderCurrentView();
  });
}

function renderOverlays() {
  const modalRoot = document.getElementById('modal-root');
  const sheetRoot = document.getElementById('sheet-root');
  if (modalRoot) modalRoot.innerHTML = renderModalOverlay(state);
  if (sheetRoot) sheetRoot.innerHTML = renderSheetOverlay(state);
  const locked = hasOpenOverlay();
  document.documentElement.classList.toggle('overlay-open', locked);
  document.body.classList.toggle('overlay-open', locked);
  if (!locked && state.pendingViewRender) requestViewRender();
}

function renderAll() {
  if (!state.ready) return;
  renderHeader();
  renderNav();
  renderCurrentView();
  renderOverlays();
}

function updateJobStatus() {
  const el = document.getElementById('job-status');
  if (el) el.innerHTML = renderJobStatus(state);
}

function showToast(message, tone = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = `<div class="toast toast-${tone}" role="status">${esc(message)}</div>`;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    const current = document.getElementById('toast-root');
    if (current) current.innerHTML = '';
  }, 3800);
}

function renderFatalError() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = `<div class="fatal-screen">
    <div class="fatal-card">
      <span class="fatal-icon">${'!'}</span>
      <h1>راه‌اندازی پایگاه داده ممکن نشد</h1>
      <p>${esc(state.fatalError || 'خطای ناشناخته در آماده‌سازی SQLite محلی رخ داد.')}</p>
      <ul>
        <li>اگر در حالت مرور خصوصی هستید، از حالت عادی مرورگر استفاده کنید.</li>
        <li>در iOS ممکن است فضای ذخیره‌سازی سایت محدود یا پاک شده باشد؛ تنظیمات Safari ← Storage را بررسی کنید.</li>
        <li>صفحه را دوباره بارگذاری کنید و در صورت تکرار، حافظهٔ سایت را پاک کنید.</li>
      </ul>
      <button type="button" class="btn btn-primary" data-action="reload-app">بارگذاری دوباره</button>
    </div>
  </div>`;
}

function setView(view) {
  if (!NAV_ITEMS.some((item) => item.id === view)) return;
  if (state.view === view) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  state.view = view;
  renderNav();
  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'auto' });
  if (view === 'daily' || view === 'radar') {
    if (view === 'daily') kickWatchlistJob({ force: false });
    if (view === 'radar') {
      kickSectorJob({ force: false });
      kickVolumeJob({ force: false });
    }
    maybeAutoRefresh();
  }
}

function maybeAutoRefresh() {
  if (!state.ready || state.marketLoading || !isOnline()) return false;
  if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') {
    return false;
  }
  if (!['daily', 'radar'].includes(state.view)) return false;
  if (!state.liveOpen) return false;
  const interval = Math.max(15, Number(state.settings.refresh_seconds) || 60) * 1000;
  if (Date.now() - state.lastMarketAttemptAt < interval) return false;
  refreshMarket({ manual: false, reason: 'auto' });
  return true;
}

function startTimers() {
  if (state.timer) clearInterval(state.timer);
  state.lastHeaderPaint = Date.now();
  state.timer = setInterval(() => {
    state.now = new Date();
    if (!state.marketStatus || state.marketStatus.source === 'local') {
      state.marketStatus = fallbackLocalStatus(state.now);
    }
    if (Date.now() - state.lastHeaderPaint >= 15000) {
      if (!hasOpenOverlay()) renderHeader();
      state.lastHeaderPaint = Date.now();
    }
    checkMarketStatusLight();
    maybeRetryOfficialDaily();
    maybeAutoRefresh();
  }, 5000);
}

function markStaleOpenStatus(status) {
  if (!status?.isOpen) return status;
  return {
    ...status,
    code: 'closed',
    label: 'بسته',
    isOpen: false,
    isPreOpen: false,
    reason: 'جلسهٔ امروز در سرور آغاز نشده است',
  };
}

function computeLiveOpen(status, serverTradeDate, todayCompact) {
  if (!status?.isOpen) return false;
  if (serverTradeDate && Number(serverTradeDate) !== Number(todayCompact)) return false;
  return true;
}

function resolveSessionTargetDate(options = {}) {
  return resolveTargetSessionDate({
    ...options,
    dailySession: state.dailySession,
    liveSession: state.liveSession,
  });
}

async function checkMarketStatusLight() {
  if (!state.ready || !state.repo || !isOnline() || state.marketLoading || state.jobs.market) return;
  if (state.jobs.statusCheck) return;
  if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible')
    return;
  if (Date.now() - (state.lastStatusCheckAt || 0) < 60 * 1000) return;
  state.lastStatusCheckAt = Date.now();
  state.jobs.statusCheck = (async () => {
    try {
      const payload = await api.getMarketOverview(1);
      const fetchedAt = new Date().toISOString();
      const indexOverview = normalizeIndexOverview(payload, fetchedAt);
      if (!indexOverview) return;
      state.marketIndex = indexOverview;
      await state.repo.setSnapshot('market_index', indexOverview);
      const next = resolveMarketStatus({ overview: indexOverview, now: new Date() });
      const todayCompact = Number(getTehranCompact(new Date()));
      const serverTradeDate = Number(indexOverview.tradeDate) || null;
      const liveOpen = computeLiveOpen(next, serverTradeDate, todayCompact);
      state.marketStatus = liveOpen ? next : markStaleOpenStatus(next);
      const wasLiveOpen = state.liveOpen;
      state.liveOpen = liveOpen;
      if (liveOpen && !wasLiveOpen) {
        ensureTradingDates({ force: true }).catch(() => {});
        refreshMarket({ manual: false, reason: 'session-open' });
      } else if (!liveOpen && wasLiveOpen) {
        refreshMarket({ manual: false, reason: 'session-close' });
      } else if (!hasOpenOverlay()) {
        renderHeader();
      }
    } catch {
      // وضعیت قبلی حفظ می‌شود؛ اتصال بعدی دوباره تلاش می‌کند.
    }
  })().finally(() => {
    state.jobs.statusCheck = null;
  });
}

function dailyAttemptAllowed(date, force) {
  if (force) return true;
  if (state.lastDailyAttemptDate === date && Date.now() - state.lastDailyAttemptAt < 120000) return false;
  return true;
}

function dailyHistoryRequestAllowed(date) {
  return canRequestDailyHistory(date, {
    now: new Date(),
    marketOpen: Boolean(state.liveOpen || state.marketStatus?.isOpen),
  });
}

const DAILY_SESSION_VALIDATION_VERSION = 1;

function isCompleteDailySession(session) {
  return Boolean(
    session && session.complete === true && Array.isArray(session.stocks) && session.stocks.length > 0,
  );
}

function catalogDailyCompletenessContext() {
  const haltedCodes = new Set();
  let catalogActiveCount = 0;
  for (const [rawCode, entry] of state.instrumentCatalog) {
    if (!entry?.insCode && !rawCode) continue;
    const code = String(entry?.insCode || rawCode);
    if (entry?.halted) haltedCodes.add(code);
    else if (entry?.symbol) catalogActiveCount += 1;
  }
  return { haltedCodes, catalogActiveCount };
}

function collectDailyWatchlistCodes(haltedCodes) {
  const codes = new Set();
  const catalogBySymbol = new Map();
  for (const [rawCode, entry] of state.instrumentCatalog) {
    if (!entry?.symbol) continue;
    catalogBySymbol.set(normalizeSymbol(entry.symbol), String(entry.insCode || rawCode));
  }
  for (const row of state.watchlist) {
    const stock = resolveStock(row);
    let code = String(row.ins_code || stock?.insCode || resolveWatchlistInsCode(row) || '').trim();
    if (!code) {
      code = catalogBySymbol.get(normalizeSymbol(row.symbol || '')) || '';
    }
    if (!code) continue;
    const catalogEntry = state.instrumentCatalog.get(code);
    if (stock?.halted || catalogEntry?.halted || haltedCodes.has(code)) continue;
    codes.add(code);
  }
  return [...codes];
}

async function ensureDailySession(
  serverTradeDate,
  { force = false, baseStocks = [], onlyTarget = false } = {},
) {
  if (!state.repo || !isOnline()) return false;
  const requested = Number(serverTradeDate) > 0 ? Number(serverTradeDate) : null;
  const metaBase =
    baseStocks.length > 0
      ? baseStocks
      : state.metadataStocks && state.metadataStocks.length > 0
        ? state.metadataStocks
        : state.stocks;
  if (
    requested &&
    state.dailySession &&
    Number(state.dailySession.tradeDate) === requested &&
    statesHaveStocks(state.dailySession) &&
    !isCompleteDailySession(state.dailySession)
  ) {
    // کش قدیمی/بدون اعتبارسنجی (مثلاً فایل ناقص نسخهٔ قبل) نباید دوباره official حساب شود.
    state.dailySession = null;
  }
  if (
    requested &&
    !force &&
    isCompleteDailySession(state.dailySession) &&
    Number(state.dailySession.tradeDate) === requested
  ) {
    return true;
  }
  const dates = [];
  if (requested) dates.push(requested);
  for (const rawDate of state.tradingDates || []) {
    const date = Number(rawDate);
    if (date > 0 && !dates.includes(date)) dates.push(date);
  }
  const candidates =
    onlyTarget && requested
      ? [requested]
      : dates
          .filter((date) => !requested || date <= requested)
          .sort((a, b) => b - a)
          .slice(0, 6);
  const { haltedCodes, catalogActiveCount } = catalogDailyCompletenessContext();
  const watchlistCodes = collectDailyWatchlistCodes(haltedCodes);

  for (const date of candidates) {
    if (
      !force &&
      isCompleteDailySession(state.dailySession) &&
      Number(state.dailySession.tradeDate) === date
    ) {
      return true;
    }
    if (!dailyHistoryRequestAllowed(date)) continue;
    if (!dailyAttemptAllowed(date, force)) continue;
    state.lastDailyAttemptDate = date;
    state.lastDailyAttemptAt = Date.now();
    try {
      const payload = await api.getDailyMarketHistory(date);
      const rows = normalizeDailySessionRows(payload);
      if (!rows.length) continue;
      const liveStocks =
        state.liveSession && Number(state.liveSession.tradeDate) === date ? state.liveSession.stocks : [];
      const stocks = buildDailySessionStocks(rows, metaBase, liveStocks);
      if (!stocks.length) continue;
      const previousCompleteCount =
        isCompleteDailySession(state.dailySession) && Number(state.dailySession.tradeDate) !== Number(date)
          ? state.dailySession.stocks.length
          : 0;
      const assessment = assessDailyCompleteness({
        stocks,
        baseStocks: metaBase,
        haltedCodes,
        watchlistCodes,
        previousCompleteCount,
        catalogActiveCount,
      });
      if (!assessment.complete) {
        console.warn('Daily session incomplete; waiting for full file', {
          date,
          rawRows: rows.length,
          matched: assessment.matchedCount,
          expected: assessment.expectedCount,
          coverage: Number(assessment.coverage.toFixed(3)),
          missingWatchlist: assessment.missingWatchlist.slice(0, 8),
          reason: assessment.reason,
        });
        continue;
      }
      const dailySession = {
        tradeDate: date,
        fetchedAt: new Date().toISOString(),
        stocks,
        totalInstruments: stocks.length,
        rawRows: rows.length,
        complete: true,
        validationVersion: DAILY_SESSION_VALIDATION_VERSION,
        matchedStocks: assessment.matchedCount,
        expectedStocks: assessment.expectedCount,
        coverage: Number(assessment.coverage.toFixed(4)),
      };
      if (!state.dailySession || Number(date) >= Number(state.dailySession.tradeDate)) {
        state.dailySession = dailySession;
        await state.repo.setSnapshot('daily_session_snapshot', dailySession);
      }
      return true;
    } catch (error) {
      console.warn('Daily session fetch failed', date, error);
    }
  }
  return false;
}

function statesHaveStocks(session) {
  return Boolean(session && Array.isArray(session.stocks) && session.stocks.length > 0);
}

function hasOfficialDailySession(date) {
  return isCompleteDailySession(state.dailySession) && Number(state.dailySession.tradeDate) === Number(date);
}

const DAILY_RETRY_DELAYS_MS = [5, 10, 20, 30, 60, 120, 240].map((minutes) => minutes * 60 * 1000);

function scheduleDailyRetry(date, attempts = 0) {
  const target = Number(date);
  if (!(target > 0) || attempts >= DAILY_RETRY_DELAYS_MS.length) {
    state.dailyRetry = null;
    return;
  }
  const previous = state.dailyRetry && Number(state.dailyRetry.date) === target ? state.dailyRetry : null;
  state.dailyRetry = {
    date: target,
    attempts,
    nextAt: Date.now() + DAILY_RETRY_DELAYS_MS[Math.max(0, attempts)],
    startedAt: previous?.startedAt || Date.now(),
  };
}

async function fetchMissingClosingStocks(tradeDate) {
  if (!state.repo || !isOnline() || !state.watchlist.length || state.liveOpen) return false;
  const date = Number(tradeDate);
  if (!(date > 0)) return false;
  const existing =
    state.closingSession && Number(state.closingSession.tradeDate) === date ? state.closingSession : null;
  const byCode = new Map((existing?.stocks || []).map((stock) => [String(stock.insCode), stock]));
  const targets = [];
  const queuedCodes = new Set();
  for (const row of state.watchlist) {
    const stock = resolveStock(row);
    const code = String(stock?.insCode || resolveWatchlistInsCode(row) || '').trim();
    if (!code || stock?.halted || queuedCodes.has(code)) continue;
    queuedCodes.add(code);
    if (byCode.has(code)) continue;
    targets.push({ row, stock, code });
  }
  if (!targets.length) return false;
  const previousDate = Number(state.sessionInfo?.tradeDate) || null;
  let fetchedAny = false;
  await runPool(targets, 3, async ({ row, stock, code }) => {
    try {
      const payload = await api.getClosingPriceInfo(code);
      const baseStock = stock || state.instrumentCatalog.get(code) || null;
      const normalized = normalizeClosingInfoStock(payload, {
        date,
        baseStock,
        previousStock: Number(previousDate) === date ? stock : null,
        previousDate,
        watchlistRow: row,
      });
      if (!normalized) return;
      normalized.insCode = code;
      byCode.set(code, normalized);
      fetchedAny = true;
    } catch (error) {
      console.warn('Closing info fetch failed', code, error);
    }
  });
  if (!fetchedAny) return false;
  const stocks = [...byCode.values()];
  state.closingSession = {
    tradeDate: date,
    fetchedAt: new Date().toISOString(),
    stocks,
    totalInstruments: stocks.length,
  };
  try {
    await state.repo.setSnapshot('closing_session_snapshot', state.closingSession);
  } catch (error) {
    console.warn('Closing session save failed', error);
  }
  return true;
}

function maybeRetryOfficialDaily() {
  const retry = state.dailyRetry;
  if (
    !retry ||
    state.jobs.dailyRetry ||
    state.jobs.market ||
    state.marketLoading ||
    !state.ready ||
    !state.repo ||
    !isOnline()
  ) {
    return;
  }
  if (state.liveOpen || state.marketStatus?.isOpen) return;
  if (!dailyHistoryRequestAllowed(retry.date)) return;
  if (Date.now() < retry.nextAt) return;
  if (hasOfficialDailySession(retry.date)) {
    state.dailyRetry = null;
    return;
  }
  const job = (async () => {
    const target = Number(retry.date);
    await ensureDailySession(target, {
      force: true,
      onlyTarget: true,
      baseStocks: state.stocks,
    });
    if (hasOfficialDailySession(target)) {
      state.dailyRetry = null;
      if (state.activeDisplay) {
        const display = selectSessionDisplay({
          isOpen: false,
          serverTradeDate: target,
          liveSession: state.liveSession,
          dailySession: state.dailySession,
        });
        if (display) {
          applyDisplaySession(display);
          await resolveWatchlistIdentity();
          await loadDerivedData();
          recomputeAll();
          requestViewRender();
        }
      }
    } else {
      scheduleDailyRetry(target, retry.attempts + 1);
    }
  })()
    .catch((error) => {
      console.warn('Official daily retry failed', error);
      scheduleDailyRetry(retry.date, retry.attempts + 1);
    })
    .finally(() => {
      state.jobs.dailyRetry = null;
    });
  state.jobs.dailyRetry = job;
}

async function refreshMarket({ manual = false, reason: _reason = 'auto' } = {}) {
  if (!state.repo) return Promise.resolve();
  if (state.jobs.market) {
    if (manual) showToast('به‌روزرسانی بازار در حال انجام است…', 'info');
    return state.jobs.market;
  }
  state.lastMarketAttemptAt = Date.now();
  state.marketLoading = true;
  state.marketError = null;
  if (!hasOpenOverlay()) renderHeader();
  requestViewRender();

  const job = (async () => {
    let liveFetched = false;
    let removedSincePrevious = false;
    const previousActiveCodes = new Set(
      (state.activeDisplay?.stocks || []).map((stock) => String(stock.insCode)),
    );
    try {
      const overviewPayload = await api.getMarketOverview(1);
      const fetchedAt = new Date().toISOString();
      const indexOverview = normalizeIndexOverview(overviewPayload, fetchedAt);
      if (indexOverview && indexOverview.value > 0) {
        state.marketIndex = indexOverview;
        await state.repo.setSnapshot('market_index', indexOverview);
      }
      state.offline = false;
      state.lastStatusCheckAt = Date.now();
      await ensureTradingDates({ force: false }).catch(() => {});

      const now = new Date();
      const todayCompact = Number(getTehranCompact(now));
      const overviewTradeDate =
        Number(indexOverview?.tradeDate) > 0
          ? Number(indexOverview.tradeDate)
          : Number(state.tradingDates[0]) > 0
            ? Number(state.tradingDates[0])
            : null;
      let status = resolveMarketStatus({ overview: indexOverview, now });
      const liveOpen = computeLiveOpen(status, overviewTradeDate, todayCompact);
      if (status.isOpen && !liveOpen) status = markStaleOpenStatus(status);
      state.marketStatus = status;
      state.liveOpen = liveOpen;

      let display = null;
      let metaStocks = [];

      if (liveOpen) {
        try {
          const marketPayload = await api.getMarketWatch();
          const liveFetchedAt = new Date().toISOString();
          const { stocks, totalInstruments } = normalizeMarketWatch(marketPayload);
          if (stocks.length > 0) {
            if (previousActiveCodes.size > 0) {
              const nextCodes = new Set(stocks.map((stock) => String(stock.insCode)));
              removedSincePrevious = [...previousActiveCodes].some((code) => !nextCodes.has(code));
            }
            const sessionDate = overviewTradeDate || todayCompact;
            const liveSession = {
              tradeDate: sessionDate,
              capturedAt: liveFetchedAt,
              fetchedAt: liveFetchedAt,
              stocks,
              totalInstruments,
            };
            state.liveSession = liveSession;
            state.metadataStocks = stocks;
            await state.repo.setSnapshot('live_session_snapshot', liveSession);
            liveFetched = true;
            display = selectSessionDisplay({
              isOpen: true,
              serverTradeDate: sessionDate,
              liveSession,
              dailySession: state.dailySession,
            });
          } else {
            state.marketError = 'دادهٔ زندهٔ بازار خالی بود؛ رکورد جلسهٔ آخر نمایش داده می‌شود.';
          }
        } catch (error) {
          state.marketError = `دریافت دادهٔ زندهٔ بازار ناموفق بود: ${toPersianErrorMessage(error)}`;
        }
      }

      if (!liveFetched) {
        const activeBaseStocks = state.stocks.filter((stock) => !stock.halted);
        const needBase =
          !statesHaveStocks(state.liveSession) &&
          !statesHaveStocks(state.dailySession) &&
          activeBaseStocks.length === 0;
        let baseStocks = activeBaseStocks;
        if (needBase && isOnline()) {
          try {
            const metaPayload = await api.getMarketWatch();
            const normalized = normalizeMarketWatch(metaPayload);
            if (normalized.stocks.length > 0) {
              metaStocks = normalized.stocks;
              state.metadataStocks = metaStocks;
              mergeStocksIntoCatalog(metaStocks);
              baseStocks = metaStocks;
            }
          } catch {
            // اگر دریافت متادیتا ممکن نبود، رکورد ذخیره‌شده استفاده می‌شود.
          }
        }
        const initialTargetDate = resolveSessionTargetDate({
          indexOverview,
          liveOpen,
          todayCompact,
          overviewTradeDate,
        });
        if (isOnline()) {
          await ensureDailySession(initialTargetDate, {
            force: manual,
            baseStocks: baseStocks.length > 0 ? baseStocks : metaStocks,
          });
        }
        const finalTargetDate = resolveSessionTargetDate({
          indexOverview,
          liveOpen,
          todayCompact,
          overviewTradeDate,
        });
        if (finalTargetDate && hasOfficialDailySession(finalTargetDate)) {
          state.dailyRetry = null;
        } else if (finalTargetDate) {
          if (isOnline()) await fetchMissingClosingStocks(finalTargetDate);
          if (!state.dailyRetry || Number(state.dailyRetry.date) !== Number(finalTargetDate)) {
            scheduleDailyRetry(finalTargetDate, 0);
          }
        }
        display = selectSessionDisplay({
          isOpen: false,
          serverTradeDate: finalTargetDate,
          liveSession: state.liveSession,
          dailySession: state.dailySession,
        });
      } else if (liveOpen) {
        state.dailyRetry = null;
      }

      if (display) {
        applyDisplaySession(display);
        await resolveWatchlistIdentity();
        if (liveFetched) await syncQueueObservationsForWatchlist();
      } else if (state.stocks.length === 0) {
        state.marketError =
          state.marketError ||
          'دادهٔ بازار هنوز در دسترس نیست. پس از بازگشایی بازار یا اتصال اینترنت دوباره تلاش کنید.';
      }

      await loadDerivedData();
      recomputeAll();
    } catch (error) {
      state.marketError = toPersianErrorMessage(error);
      state.marketStatus = state.marketStatus || fallbackLocalStatus();
      state.liveOpen = false;
      recomputeAll();
      showToast('دریافت دادهٔ بازار ناموفق بود؛ دادهٔ ذخیره‌شده نمایش داده می‌شود.', 'error');
    } finally {
      state.marketLoading = false;
      state.jobs.market = null;
      if (!hasOpenOverlay()) renderHeader();
      requestViewRender();
      if (removedSincePrevious) state.catalogForcePending = true;
      if (isOnline()) kickDerivedJobs({ force: manual && liveFetched });
    }
  })();

  state.jobs.market = job;
  return job;
}

function kickDerivedJobs({ force = false } = {}) {
  if (!state.ready || !isOnline()) return;
  kickWatchlistJob({ force });
  kickSectorJob({ force: false });
  kickVolumeJob({ force: false });
  const catalogForce = Boolean(state.catalogForcePending);
  state.catalogForcePending = false;
  kickCatalogJob({ force: catalogForce });
}

function kickCatalogJob({ force = false } = {}) {
  if (state.jobs.catalog) {
    if (force) state.catalogForcePending = true;
    return state.jobs.catalog;
  }
  if (!state.ready || !state.repo || !isOnline()) return Promise.resolve();
  if (!force && state.catalogBackoffUntil > Date.now()) return Promise.resolve();
  if (
    !force &&
    Number(state.catalogMeta?.version) === CATALOG_VERSION &&
    state.catalogMeta?.scannedAt &&
    isSameTehranDay(state.catalogMeta.scannedAt, state.now)
  ) {
    return Promise.resolve();
  }
  const job = (async () => {
    // بعد از اولین رنگ‌آمیزی/پایان جاب‌های سبک‌تر اجرا شود تا باز شدن مودال/شیت کند نشود.
    await new Promise((resolve) => setTimeout(resolve, 800));
    if (!isOnline()) return;
    await runCatalogJob({ force });
    state.catalogBackoffUntil = 0;
  })()
    .catch((error) => {
      state.catalogBackoffUntil = Date.now() + 30 * 60 * 1000;
      console.warn('Catalog job failed; retry postponed', error);
    })
    .finally(() => {
      state.jobs.catalog = null;
      if (state.catalogForcePending) {
        state.catalogForcePending = false;
        kickCatalogJob({ force: true });
      }
    });
  state.jobs.catalog = job;
  return job;
}

async function runCatalogJob({ force = false } = {}) {
  const activeStocks = state.stocks.filter((stock) => !stock.halted);
  mergeStocksIntoCatalog(activeStocks);

  const payload = await api.getInstrumentStateTop(10000);
  const latestStates = latestInstrumentStates(payload);
  if (latestStates.size === 0) throw new Error('وضعیت ابزارهای بازار خالی بود.');

  const watchlistSymbols = new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
  const candidates = [];
  for (const entry of latestStates.values()) {
    if (!isHaltedState(entry)) continue;
    const code = String(entry.insCode ?? '').trim();
    if (!code) continue;
    const existing = state.instrumentCatalog.get(code);
    const watched = watchlistSymbols.has(normalizeSymbol(entry.lVal18AFC ?? ''));
    const knownOrdinary = Boolean(
      existing &&
      existing.symbol &&
      [300, 303, 309, 313].includes(Number(existing.yVal)) &&
      [1, 2, 4].includes(Number(existing.flow)),
    );
    if (!knownOrdinary && !watched && !looksLikeOrdinaryHaltedCandidate(entry)) continue;
    candidates.push({ code, entry, existing });
  }
  const candidateCodes = new Set(candidates.map((item) => item.code));
  for (const [code, existing] of state.instrumentCatalog) {
    if (!existing?.halted || candidateCodes.has(code) || !catalogEntryNeedsRefresh(existing)) continue;
    candidates.push({
      code,
      entry: {
        insCode: code,
        dEven: existing.haltedSince,
        cEtavalTitle: existing.haltedTitle,
        lVal18AFC: existing.symbol,
        lVal30: existing.name,
      },
      existing,
    });
  }

  const refreshCandidate = async ({ code, entry, existing }) => {
    let info = state.instrumentInfo.get(code);
    if (!info || !info.insID) {
      try {
        const infoPayload = await api.getInstrumentInfo(code, { timeoutMs: 15000, retries: 1 });
        const normalized = normalizeInstrumentInfo(infoPayload);
        if (!normalized) return false;
        if (!normalized.insCode) normalized.insCode = code;
        normalized.updatedAt = new Date().toISOString();
        info = normalized;
        state.instrumentInfo.set(code, info);
        await state.repo.setInstrumentInfoCache(code, info);
      } catch (error) {
        console.warn('Catalog info failed', code, error);
        return true;
      }
    }
    if (!isOrdinaryInstrumentInfo(info)) return false;
    if (!force && existing?.halted && !catalogEntryNeedsRefresh(existing)) return false;

    let historyRows = [];
    try {
      const historyPayload = await api.getPriceHistoryTop(code, 30);
      historyRows = normalizePriceHistory(historyPayload);
    } catch (error) {
      console.warn('Catalog history failed', code, error);
      return true;
    }
    const neededDays = Math.max(1, Math.floor(Number(state.settings.volume_avg_days) || 20));
    const actualCount = historyRows.filter((row) => row.volume > 0 || row.trades > 0).length;
    if (actualCount < neededDays + 1) {
      try {
        const longerPayload = await api.getPriceHistoryTop(code, 120);
        historyRows = normalizePriceHistory(longerPayload);
      } catch {
        // همان تاریخچهٔ کوتاه قابل استفاده است.
      }
    }
    const stock = buildHaltedStockFromInfo(info, historyRows, {
      haltedSince: Number(entry?.dEven) || Number(existing?.haltedSince) || null,
      haltedTitle: entry?.cEtavalTitle || existing?.haltedTitle || 'ممنوع-متوقف',
      symbol: entry?.lVal18AFC || existing?.symbol,
      name: entry?.lVal30 || existing?.name,
    });
    if (!stock) return false;
    state.instrumentCatalog.set(code, compactCatalogStock(stock));
    return false;
  };

  const failedCandidates = [];
  await runPool(candidates, 2, async (item) => {
    const retry = await refreshCandidate(item);
    if (retry) failedCandidates.push(item);
  });
  if (failedCandidates.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const stillFailed = [];
    await runPool(failedCandidates, 1, async (item) => {
      const retry = await refreshCandidate(item);
      if (retry) stillFailed.push(item);
    });
    if (stillFailed.length > 0) {
      console.warn(
        'Catalog candidates remained unfetched',
        stillFailed.map((item) => item.code),
      );
    }
  }

  state.catalogMeta = { ...state.catalogMeta, scannedAt: new Date().toISOString() };
  await saveInstrumentCatalog();

  if (state.activeDisplay) {
    applyDisplaySession(state.activeDisplay);
    await resolveWatchlistIdentity();
    await loadDerivedData();
    // کاتالوگ، فهرست سهام (متوقف‌ها) را تغییر می‌دهد؛ رادار باید یک‌بار از نو ساخته شود.
    state.radarBase = [];
    recomputeAll();
    kickWatchlistJob({ force: false });
    renderHeader();
    requestViewRender();
  }
}

function watchlistNeedsWork() {
  if (!state.watchlist.length || !state.stocks.length) return false;
  const sessionDate = getServerTradeDate() || getTehranCompact(state.now);
  return state.watchlist.some((row) => {
    const stock = resolveStock(row);
    if (!stock) return false;
    const info = state.instrumentInfo.get(stock.insCode);
    if (!info || !isFreshToday(info.updatedAt)) return true;
    const flow = state.flowCache.get(stock.insCode);
    if (!flow || Number(flow.tradeDate) !== Number(sessionDate)) return true;
    const needsChange = !(row.buy_price > 0) || !(row.sale_price > 0);
    if (needsChange) {
      const price = state.priceCache.get(stock.insCode);
      if (!price || !isFreshToday(price.updatedAt)) return true;
    }
    return false;
  });
}

async function syncQueueObservations(rows) {
  const sessionDate = Number(getSessionDate());
  if (!(sessionDate > 0)) return;
  for (const { stock } of rows) {
    const info = state.instrumentInfo.get(stock.insCode) || null;
    const queue = detectQueue(stock, info);
    if (!queue.active || !(queue.volume > 0)) continue;
    await state.repo.saveQueueLivePeak({
      insCode: stock.insCode,
      tradeDate: sessionDate,
      side: queue.side,
      volume: queue.volume,
    });
  }
}

async function syncQueueObservationsForWatchlist() {
  if (!state.watchlist.length || !state.stocks.length) return;
  const rows = state.watchlist.map((row) => ({ row, stock: resolveStock(row) })).filter((item) => item.stock);
  if (rows.length) await syncQueueObservations(rows);
}

function updateQueueBackfillUi() {
  if (typeof document === 'undefined') return;
  const elements = document.querySelectorAll('[data-queue-history]');
  for (const element of elements) {
    const code = element.dataset.queueHistory;
    const stock = (state.stocks || []).find((item) => String(item.insCode) === String(code));
    if (stock) element.innerHTML = renderQueueHistoryControl(stock, state);
  }
}

async function handleQueueBackfillMessage(message) {
  const job = state.queueBackfill;
  if (!job || message.jobId !== job.jobId) return;
  if (message.type === 'started') {
    const total = Number(message.total);
    if (Number.isFinite(total) && total > 0) job.total = total;
    updateQueueBackfillUi();
    return;
  }
  if (message.type === 'day') {
    if (message.ok) {
      try {
        await state.repo.saveQueueHistoricalDay({
          insCode: job.insCode,
          tradeDate: Number(message.date),
          buyPeak: Number(message.buyPeak) || 0,
          sellPeak: Number(message.sellPeak) || 0,
          buyEpisodes: Number(message.buyEpisodes) || 0,
          sellEpisodes: Number(message.sellEpisodes) || 0,
          fetchedAt: new Date().toISOString(),
        });
      } catch (error) {
        job.failed += 1;
        if (job.errors.length < 5) job.errors.push(`${message.date}: ${storageErrorMessage(error)}`);
      }
    } else {
      job.failed += 1;
      if (job.errors.length < 5) job.errors.push(`${message.date}: ${message.error || 'خطای دریافت'}`);
    }
    job.done += 1;
    updateQueueBackfillUi();
    return;
  }
  if (message.type === 'done') {
    await finishQueueBackfill({ cancelled: false });
  }
}

async function finishQueueBackfill({ cancelled = false, error = null } = {}) {
  const job = state.queueBackfill;
  if (!job) return;
  const worker = state.queueBackfillWorker;
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore
    }
  }
  state.queueBackfillWorker = null;
  state.queueBackfill = null;
  try {
    await loadDerivedData();
  } catch {
    // ignore refresh errors; report stays usable.
  }
  recomputeAll();
  updateQueueBackfillUi();
  requestViewRender();
  const saved = Math.max(0, job.done - job.failed);
  if (error) {
    showToast(`ساخت تاریخچهٔ صف ناموفق بود: ${error}`, 'error');
  } else if (cancelled) {
    showToast(`ساخت تاریخچه لغو شد؛ ${formatNumber(saved)} روز ذخیره‌شده ماند.`, 'info');
  } else if (job.failed > 0) {
    showToast(
      `${formatNumber(saved)} روز ذخیره شد؛ ${formatNumber(job.failed)} روز ناموفق بود. دوباره می‌توانی تلاش کنی.`,
      'warning',
    );
  } else {
    showToast(`تاریخچهٔ صف ${job.symbol} کامل شد (${formatNumber(job.done)} روز).`, 'success');
  }
}

async function startQueueBackfill(insCode) {
  if (state.queueBackfill?.running) {
    showToast('یک ساخت تاریخچهٔ صف در حال انجام است؛ اول آن را کامل یا لغو کن.', 'info');
    return;
  }
  if (!isOnline()) {
    showToast('برای ساخت تاریخچهٔ صف به اینترنت نیاز است.', 'error');
    return;
  }
  if (typeof Worker === 'undefined') {
    showToast('مرورگر از Web Worker پشتیبانی نمی‌کند.', 'error');
    return;
  }
  if (!state.repo) return;
  const stock = (state.stocks || []).find((item) => String(item.insCode) === String(insCode));
  if (!stock?.insCode) {
    showToast('این سهم در اسنپ‌شات فعلی پیدا نشد.', 'error');
    return;
  }
  const sessionDate = getSessionDate();
  const window = getQueueWindow(sessionDate);
  if (!(window.total > 0) || window.startDate === null) {
    showToast('تاریخ‌های معاملاتی برای پنجرهٔ صف در دسترس نیست.', 'warning');
    return;
  }
  let cachedDates;
  try {
    cachedDates = await state.repo.getQueueCachedDates(stock.insCode, window.startDate, sessionDate);
  } catch (error) {
    showToast(storageErrorMessage(error), 'error');
    return;
  }
  const missing = window.dates.filter((date) => !cachedDates.has(Number(date)));
  if (!missing.length) {
    showToast(`تاریخچهٔ صف ${stock.symbol} برای پنجرهٔ ${formatNumber(window.days)} روزه کامل است.`, 'info');
    return;
  }
  const jobId = `qb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  state.queueBackfill = {
    jobId,
    insCode: String(stock.insCode),
    symbol: stock.symbol,
    total: missing.length,
    done: 0,
    failed: 0,
    running: true,
    errors: [],
    startedAt: Date.now(),
  };
  state.queueBackfillChain = Promise.resolve();
  updateQueueBackfillUi();
  try {
    const worker = new Worker(new URL('./workers/queueBackfillWorker.js', import.meta.url), {
      type: 'module',
    });
    state.queueBackfillWorker = worker;
    const rpcHost = createBackfillRpcHost({
      requestUrl: (url, options) => api.requestUrl(url, options),
      isActive: () =>
        Boolean(
          state.queueBackfill && state.queueBackfill.jobId === jobId && state.queueBackfillWorker === worker,
        ),
    });
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === 'fetch') {
        rpcHost.handleMessage(worker, message).catch((error) => {
          console.warn('Queue backfill RPC failed', error);
        });
        return;
      }
      if (!state.queueBackfill || state.queueBackfill.jobId !== message.jobId) return;
      state.queueBackfillChain = state.queueBackfillChain
        .then(() => handleQueueBackfillMessage(message))
        .catch((error) => {
          console.warn('Queue backfill message failed', error);
        });
    };
    worker.onerror = (event) => {
      if (!state.queueBackfill) return;
      const message = event?.message || 'خطای Web Worker';
      state.queueBackfillChain = state.queueBackfillChain
        .then(() => finishQueueBackfill({ cancelled: false, error: message }))
        .catch(() => {});
    };
    worker.postMessage({
      type: 'backfill',
      jobId,
      items: missing.map((date) => {
        const urls = queueBackfillUrls(stock.insCode, date);
        return { date, thresholdUrl: urls.threshold, historyUrl: urls.history };
      }),
    });
  } catch (error) {
    state.queueBackfill = null;
    state.queueBackfillWorker = null;
    updateQueueBackfillUi();
    showToast(`اجرای Worker ممکن نشد: ${toPersianErrorMessage(error)}`, 'error');
  }
}

function cancelQueueBackfill() {
  if (!state.queueBackfill?.running) return;
  const worker = state.queueBackfillWorker;
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore
    }
  }
  state.queueBackfillWorker = null;
  state.queueBackfillChain = state.queueBackfillChain
    .then(() => finishQueueBackfill({ cancelled: true }))
    .catch(() => {});
}

function kickWatchlistJob({ force = false } = {}) {
  if (state.jobs.watchlist) {
    state.watchlistRecheckPending = true;
    return state.jobs.watchlist;
  }
  if (!state.ready || !state.repo || !isOnline()) return Promise.resolve();
  if (!state.watchlist.length || !state.stocks.length) return Promise.resolve();
  if (!force && state.watchlistBackoffUntil > Date.now()) return Promise.resolve();
  if (!force && !watchlistNeedsWork()) return Promise.resolve();

  const job = runWatchlistJob(force)
    .catch((error) => {
      const message = toPersianErrorMessage(error);
      state.watchlistBackoffUntil = Date.now() + 60 * 1000;
      state.derivedErrors.watchlist = message;
      state.watchlistJob = { ...state.watchlistJob, running: false, error: message };
      updateJobStatus();
    })
    .finally(() => {
      state.jobs.watchlist = null;
      const pending = state.watchlistRecheckPending;
      state.watchlistRecheckPending = false;
      if (pending && isOnline() && state.ready) kickWatchlistJob({ force: false });
    });
  state.jobs.watchlist = job;
  return job;
}

async function runWatchlistJob(force) {
  const rows = state.watchlist.map((row) => ({ row, stock: resolveStock(row) })).filter((item) => item.stock);
  if (!rows.length) return;

  const total = rows.length * 2;
  state.watchlistJob = {
    running: true,
    done: 0,
    total,
    message: 'در حال دریافت اطلاعات سهم‌ها و P/E صنعت…',
    error: null,
  };
  state.derivedErrors.watchlist = null;
  updateJobStatus();

  let done = 0;
  let lastError = null;
  const bump = (phase) => {
    done += 1;
    state.watchlistJob.done = done;
    state.watchlistJob.message =
      phase === 'info'
        ? 'در حال دریافت اطلاعات سهم‌ها و P/E صنعت…'
        : 'در حال دریافت سرانهٔ حقیقی و تاریخچهٔ قیمت…';
    updateJobStatus();
  };

  try {
    await ensureTradingDates({ force: false });
  } catch (error) {
    lastError = toPersianErrorMessage(error);
  }

  await runPool(rows, 2, async ({ stock }) => {
    const insCode = stock.insCode;
    const cached = state.instrumentInfo.get(insCode);
    try {
      if (force || !cached || !isFreshToday(cached.updatedAt)) {
        const payload = await api.getInstrumentInfo(insCode);
        const info = normalizeInstrumentInfo(payload);
        if (info) {
          const nowIso = new Date().toISOString();
          info.updatedAt = nowIso;
          state.instrumentInfo.set(insCode, info);
          await state.repo.setInstrumentInfoCache(insCode, info);
          const sectorCode = String(info.sectorCode || stock.sectorCode || '');
          if (sectorCode && info.sectorPE > 0) {
            await persistSector(
              sectorCode,
              info.sectorName || state.sectorCache.get(sectorCode)?.sector_name || '',
              info.sectorPE,
              'direct',
              nowIso,
            );
          }
        }
      }
    } catch (error) {
      lastError = toPersianErrorMessage(error);
    } finally {
      bump('info');
    }
  });

  await syncQueueObservations(rows);
  await loadDerivedData();

  const sessionDate = Number(getServerTradeDate()) || Number(getTehranCompact(state.now));
  await runPool(rows, 2, async ({ row, stock }) => {
    const insCode = stock.insCode;

    const cachedFlow = state.flowCache.get(insCode);
    if (force || !cachedFlow || Number(cachedFlow.tradeDate) !== Number(sessionDate)) {
      try {
        const [histResult, todayResult] = await Promise.allSettled([
          api.getClientTypeHistory(insCode),
          api.getClientTypeToday(insCode),
        ]);
        if (histResult.status === 'rejected' && todayResult.status === 'rejected') {
          throw histResult.reason;
        }
        let records =
          histResult.status === 'fulfilled' ? normalizeClientHistory(histResult.value).slice(0, 120) : [];
        if (todayResult.status === 'fulfilled') {
          const vwap = stock.volume > 0 && stock.value > 0 ? stock.value / stock.volume : 0;
          const todayRecord = normalizeClientToday(todayResult.value, {
            insCode,
            vwap,
            date: Number(sessionDate),
            fallbackPrice: getBasisPrice(stock, state.settings.price_basis),
          });
          if (todayRecord && !records.some((record) => Number(record.date) === Number(todayRecord.date))) {
            records = [todayRecord, ...records];
          }
        }
        const nowIso = await state.repo.setFlowCache(insCode, Number(sessionDate), records);
        state.flowCache.set(insCode, {
          tradeDate: Number(sessionDate),
          records,
          fetchedAt: nowIso,
          updatedAt: nowIso,
        });
      } catch (error) {
        lastError = toPersianErrorMessage(error);
      }
    }

    const needsChange = !(row.buy_price > 0) || !(row.sale_price > 0);
    if (needsChange) {
      const cachedPrice = state.priceCache.get(insCode);
      try {
        if (force || !cachedPrice || !isFreshToday(cachedPrice.updatedAt)) {
          const payload = await api.getPriceHistory(insCode);
          const priceRows = normalizePriceHistory(payload).slice(0, MAX_PRICE_HISTORY_ROWS);
          const nowIso = await state.repo.setPriceHistoryCache(insCode, priceRows);
          state.priceCache.set(insCode, { rows: priceRows, updatedAt: nowIso });
        }
      } catch (error) {
        lastError = toPersianErrorMessage(error);
      }
    }

    bump('analysis');
  });

  state.watchlistJob = {
    running: false,
    done,
    total,
    message: '',
    error: lastError,
  };
  if (lastError) {
    state.watchlistBackoffUntil = Date.now() + 60 * 1000;
    state.derivedErrors.watchlist = `برخی اطلاعات تکمیلی واچ‌لیست دریافت نشد: ${lastError}`;
  } else {
    state.watchlistBackoffUntil = 0;
  }
  if (!state.liveOpen && state.watchlist.length && isOnline()) {
    const target = resolveSessionTargetDate({
      indexOverview: state.marketIndex,
      liveOpen: false,
      todayCompact: Number(getTehranCompact(state.now)),
      overviewTradeDate: Number(state.marketIndex?.tradeDate) || null,
    });
    if (target && !hasOfficialDailySession(target)) {
      try {
        const changed = await fetchMissingClosingStocks(target);
        if (changed && state.activeDisplay) {
          applyDisplaySession(state.activeDisplay);
          await resolveWatchlistIdentity();
          await loadDerivedData();
        }
      } catch (error) {
        console.warn('Closing fallback during watchlist job failed', error);
      }
    }
  }
  recomputeAll();
  updateJobStatus();
  requestViewRender();
}

async function persistSector(sectorCode, sectorName, sectorPe, source, updatedAt) {
  const entry = {
    sector_code: String(sectorCode),
    sector_name: sectorName || '',
    sector_pe: Number.isFinite(sectorPe) && sectorPe > 0 ? sectorPe : null,
    source,
    updated_at: updatedAt,
  };
  state.sectorCache.set(entry.sector_code, entry);
  await state.repo.setSectorCache({
    sectorCode: entry.sector_code,
    sectorName: entry.sector_name,
    sectorPe: entry.sector_pe,
    source,
    updatedAt,
  });
}

function collectSectorGroups() {
  const groups = new Map();
  for (const stock of state.stocks) {
    const code = String(stock.sectorCode || '');
    if (!code) continue;
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(stock);
  }
  return groups;
}

function kickSectorJob({ force = false } = {}) {
  if (state.jobs.sectors) return state.jobs.sectors;
  if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
  if (force) state.sectorAttempted.clear();

  const groups = collectSectorGroups();
  const fallbackMap = buildSectorPeFallback(state.stocks);
  const needed = [];

  for (const [sectorCode, list] of groups) {
    let entry = state.sectorCache.get(sectorCode);
    if (!force && (!entry || !isFreshToday(entry.updated_at) || entry.source !== 'direct')) {
      const cachedInfo = list
        .map((stock) => state.instrumentInfo.get(stock.insCode))
        .find((info) => info && info.sectorPE > 0 && isFreshToday(info.updatedAt));
      if (cachedInfo) {
        entry = {
          sector_code: sectorCode,
          sector_name: cachedInfo.sectorName || entry?.sector_name || '',
          sector_pe: cachedInfo.sectorPE,
          source: 'direct',
          updated_at: cachedInfo.updatedAt,
        };
        needed.push({ sectorCode, stock: list[0], cachedInfo });
        continue;
      }
    }
    const needsDirect = force || !entry || !isFreshToday(entry.updated_at) || entry.source !== 'direct';
    if (!needsDirect) continue;
    if (!force && state.sectorAttempted.has(sectorCode)) continue;
    needed.push({ sectorCode, stock: list[0] });
  }

  const cachedPersists = needed
    .filter((item) => item.cachedInfo)
    .map((item) =>
      persistSector(
        item.sectorCode,
        item.cachedInfo.sectorName,
        item.cachedInfo.sectorPE,
        'direct',
        item.cachedInfo.updatedAt,
      ).catch(() => {}),
    );
  const networkNeeded = needed.filter((item) => !item.cachedInfo);
  if (!networkNeeded.length) {
    if (cachedPersists.length > 0) {
      Promise.all(cachedPersists).then(() => {
        recomputeAll();
        requestViewRender();
      });
    }
    return Promise.resolve();
  }

  state.sectorRefresh = {
    running: true,
    done: 0,
    total: networkNeeded.length,
    error: null,
  };
  state.derivedErrors.sectors = null;
  updateJobStatus();

  const job = (async () => {
    let lastError = null;
    await runPool(networkNeeded, 2, async ({ sectorCode, stock }) => {
      state.sectorAttempted.add(sectorCode);
      try {
        const payload = await api.getInstrumentInfo(stock.insCode);
        const info = normalizeInstrumentInfo(payload);
        if (!info) throw new Error('پاسخ اطلاعات سهم نامعتبر بود.');
        const nowIso = new Date().toISOString();
        info.updatedAt = nowIso;
        state.instrumentInfo.set(stock.insCode, info);
        await state.repo.setInstrumentInfoCache(stock.insCode, info);
        const existing = state.sectorCache.get(sectorCode);
        const name = info.sectorName || existing?.sector_name || '';
        if (info.sectorPE > 0) {
          await persistSector(sectorCode, name, info.sectorPE, 'direct', nowIso);
        } else {
          const fallback = fallbackMap.get(sectorCode)?.pe ?? null;
          await persistSector(sectorCode, name, fallback, fallback > 0 ? 'median' : 'none', nowIso);
        }
      } catch (error) {
        lastError = toPersianErrorMessage(error);
      } finally {
        state.sectorRefresh.done += 1;
        updateJobStatus();
      }
    });

    state.sectorRefresh = {
      running: false,
      done: state.sectorRefresh.done,
      total: networkNeeded.length,
      error: lastError,
    };
    if (lastError) {
      state.derivedErrors.sectors =
        'برخی P/Eهای صنعت دریافت نشدند؛ برای صنایع بدون داده، میانهٔ P/E سهم‌ها به‌صورت «تخمینی» نمایش داده می‌شود.';
    }
    recomputeAll();
    updateJobStatus();
    requestViewRender();
  })()
    .catch((error) => {
      const message = toPersianErrorMessage(error);
      state.derivedErrors.sectors = message;
      state.sectorRefresh = { ...state.sectorRefresh, running: false, error: message };
      updateJobStatus();
    })
    .finally(() => {
      state.jobs.sectors = null;
    });

  state.jobs.sectors = job;
  return job;
}

async function ensureTradingDates({ force = false } = {}) {
  const todayCompact = getTehranCompact(state.now);
  const isOpen = Boolean(state.liveOpen || state.marketStatus?.isOpen);
  const sameDay = state.tradingDatesUpdatedAt && isSameTehranDay(state.tradingDatesUpdatedAt, state.now);
  if (!force && state.tradingDates.length > 0 && sameDay) {
    if (!isOpen || state.tradingDates[0] === todayCompact) return state.tradingDates;
    if (Date.now() - state.tradingDatesAttemptedAt < 5 * 60 * 1000) return state.tradingDates;
  }
  if (state.jobs.tradingDates) return state.jobs.tradingDates;

  state.tradingDatesAttemptedAt = Date.now();
  const job = (async () => {
    try {
      const payload = await api.getIndexHistory();
      const dates = extractTradingDates(payload, 120);
      if (!dates.length) throw new Error('تاریخ‌های معاملاتی از سرور بورس دریافت نشد.');
      const savedAt = await state.repo.setSnapshot('trading_dates', { dates });
      state.tradingDates = dates;
      state.tradingDatesUpdatedAt = savedAt;
      return dates;
    } catch (error) {
      if (state.tradingDates.length > 0) {
        console.warn('Trading dates refresh failed; using cache.', error);
        return state.tradingDates;
      }
      throw error;
    }
  })().finally(() => {
    state.jobs.tradingDates = null;
  });
  state.jobs.tradingDates = job;
  return job;
}

const VOLUME_HISTORY_KEEP_DAYS = 120;
const VOLUME_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const VOLUME_FAILURE_COOLDOWN_MS = 10 * 60 * 1000;

function kickVolumeJob({ force = false, minDays = 0 } = {}) {
  if (state.jobs.volumes) {
    const requested = Math.max(0, Math.floor(Number(minDays) || 0));
    if (requested > (Number(state.volumeMeta?.builtDays) || 0)) {
      state.pendingVolumeMinDays = Math.max(state.pendingVolumeMinDays || 0, requested);
    }
    return state.jobs.volumes;
  }
  if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
  if (!force && state.volumeFailedAt && Date.now() - state.volumeFailedAt < VOLUME_FAILURE_COOLDOWN_MS) {
    return Promise.resolve();
  }

  const job = runVolumeJob(force, minDays)
    .catch((error) => {
      state.volumeFailedAt = Date.now();
      const message = toPersianErrorMessage(error);
      state.volumeBuild = { ...state.volumeBuild, running: false, error: message };
      state.derivedErrors.volumes = message;
      updateJobStatus();
      showToast('ساخت میانگین حجم ناموفق بود؛ در به‌روزرسانی بعدی دوباره تلاش می‌شود.', 'warning');
    })
    .finally(() => {
      state.jobs.volumes = null;
      const pending = state.pendingVolumeMinDays || 0;
      state.pendingVolumeMinDays = 0;
      if (pending > 0 && pending > (Number(state.volumeMeta?.builtDays) || 0) && isOnline()) {
        kickVolumeJob({ force: false, minDays: pending });
      }
    });
  state.jobs.volumes = job;
  return job;
}

async function runVolumeJob(force, minDays = 0) {
  await ensureTradingDates({ force: false });
  if (!state.tradingDates.length) {
    throw new Error('تاریخ‌های معاملاتی در دسترس نیستند؛ میانگین حجم ساخته نشد.');
  }
  const volumeDays = Math.max(1, Math.floor(Number(state.settings.volume_avg_days) || 20));
  const requestedDays = Math.max(0, Math.floor(Number(minDays) || 0));
  const targetDays = Math.max(volumeDays, requestedDays);
  const refDate = Number(state.tradingDates[0]);
  const meta = state.volumeMeta;

  const storedBefore = await state.repo.getDailyVolumeDates();
  const plan = rankVolumeHistoryDates({
    tradingDates: state.tradingDates,
    refDate,
    targetDays,
    storedDates: storedBefore,
  });

  const metaFresh = Boolean(
    !force &&
    meta &&
    Number(meta.refDate) === Number(refDate) &&
    Number(meta.targetDays) >= targetDays &&
    Number(meta.builtDays ?? 0) >= targetDays,
  );

  if (metaFresh) {
    const count = await state.repo.getDailyVolumeCount();
    const closeCount = await state.repo.getDailyCloseCount();
    if (count > 0 && closeCount > 0) {
      state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
      state.closeMap = await state.repo.getDailyCloseMap();
      recomputeAll();
      return;
    }
  }

  const lastBuildMs = Date.parse(meta?.builtAt || meta?.updatedAt || '');
  const partialCooldown = Boolean(
    !force &&
    meta &&
    Number(meta.targetDays) >= targetDays &&
    Number(meta.builtDays ?? 0) < Number(meta.targetDays ?? 0) &&
    Number.isFinite(lastBuildMs) &&
    Date.now() - lastBuildMs < VOLUME_RETRY_COOLDOWN_MS,
  );
  if (partialCooldown && plan.storedCount > 0) {
    state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
    state.closeMap = await state.repo.getDailyCloseMap();
    recomputeAll();
    return;
  }

  if (!plan.orderedDates.length) {
    throw new Error('روز معاملاتی گذشته‌ای برای محاسبهٔ میانگین حجم پیدا نشد.');
  }

  const storedDates = new Set(storedBefore.map(Number));
  const entries = [];
  const successDates = [];
  const failures = [];

  const fetchDates = async (dates) => {
    await runPool(dates, 2, async (date) => {
      try {
        const payload = await api.getDailyMarketHistory(date);
        const dayEntries = [];
        for (const [rawInsCode, entryDate, volume, close, instrumentId] of extractDailyVolumes(
          payload,
          date,
        )) {
          const insCode =
            (instrumentId && state.insCodeByInsID.get(String(instrumentId))) || String(rawInsCode);
          if (!state.stocksByIns.has(String(insCode))) continue;
          dayEntries.push([String(insCode), entryDate, volume, close]);
        }
        if (dayEntries.length > 0) {
          entries.push(...dayEntries);
          successDates.push(date);
          storedDates.add(date);
        } else {
          failures.push(date);
        }
      } catch {
        failures.push(date);
      } finally {
        state.volumeBuild.done += 1;
        updateJobStatus();
      }
    });
  };

  const countStoredInOrder = () =>
    plan.orderedDates.reduce((count, date) => count + (storedDates.has(date) ? 1 : 0), 0);

  if (plan.missingWindowDates.length > 0) {
    state.volumeBuild = {
      running: true,
      done: 0,
      total: plan.missingWindowDates.length,
      error: null,
    };
    updateJobStatus();
    await fetchDates(plan.missingWindowDates);

    // اگر چند فایل پنجرهٔ اصلی ناموفق بودند، فقط به اندازهٔ همان کسری از روزهای قدیمی‌تر
    // جایگزین گرفته می‌شود؛ در قطعی/بلاک سرور، تاریخچه را تا انتها دانلود نمی‌کنیم.
    const shortfall = targetDays - countStoredInOrder();
    if (failures.length > 0 && shortfall > 0 && plan.replacementDates.length > 0) {
      const batch = plan.replacementDates.slice(0, shortfall);
      state.volumeBuild.total += batch.length;
      await fetchDates(batch);
    }
  }

  if (entries.length === 0 && countStoredInOrder() === 0) {
    throw new Error(
      'دریافت فایل‌های روزانه برای ساخت میانگین حجم ناموفق بود. اتصال اینترنت، تحریم یا VPN را بررسی کنید.',
    );
  }

  if (entries.length > 0) {
    await state.repo.upsertDailyVolumes(entries, VOLUME_HISTORY_KEEP_DAYS);
  }
  const freshStored = new Set((await state.repo.getDailyVolumeDates()).map(Number));
  const keptDates = plan.orderedDates.filter((date) => freshStored.has(date));
  const failedDates = [...new Set(failures)];
  const metaData = {
    refDate,
    targetDays,
    builtDays: keptDates.length,
    dates: keptDates,
    builtAt: new Date().toISOString(),
    failures: failedDates,
  };
  const savedAt = await state.repo.setSnapshot('volume_history_meta', metaData);
  state.volumeMeta = { ...metaData, updatedAt: savedAt };
  state.volumeFailedAt = 0;
  state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
  state.closeMap = await state.repo.getDailyCloseMap();
  if (state.volumeBuild.running) {
    state.volumeBuild = {
      running: false,
      done: state.volumeBuild.done,
      total: state.volumeBuild.total,
      error: null,
    };
  }
  if (failedDates.length > 0) {
    state.derivedErrors.volumes = `دریافت ${formatNumber(failedDates.length)} فایل روزانه ناموفق بود؛ میانگین حجم با ${formatNumber(Math.min(keptDates.length, targetDays))} روز موجود محاسبه شد.`;
  } else {
    state.derivedErrors.volumes = null;
  }
  recomputeAll();
  updateJobStatus();
  requestViewRender();
}

function formatSettingInput(param, value) {
  if (param.type === 'select') return value;
  return Number.isFinite(Number(value)) ? formatNumber(Number(value), { max: 2 }) : '';
}

async function handleSettingChange(input) {
  const key = input.dataset.setting;
  const param = SETTING_PARAM_MAP.get(key);
  if (!param) return;
  const rawValue = param.type === 'select' ? input.value : input.value;
  const normalized = normalizeSettingValue(key, rawValue);
  if (normalized === null) {
    input.value = formatSettingInput(param, state.settings[key]);
    const rangeHint =
      param.type === 'number' && Number.isFinite(param.min) && Number.isFinite(param.max)
        ? ` مقدار باید بین ${formatNumber(param.min, { max: 2 })} تا ${formatNumber(param.max, { max: 2 })} ${param.unit || ''} باشد.`
        : '';
    showToast(`مقدار «${param.label_fa}» نامعتبر است.${rangeHint}`.trim(), 'error');
    return;
  }
  if (normalized === state.settings[key]) {
    input.value = formatSettingInput(param, normalized);
    return;
  }
  const previous = state.settings[key];
  state.settings[key] = normalized;
  try {
    await state.repo.setSetting(key, normalized);
  } catch (error) {
    state.settings[key] = previous;
    input.value = formatSettingInput(param, previous);
    showToast(storageErrorMessage(error), 'error');
    return;
  }
  input.value = formatSettingInput(param, normalized);
  showToast(`«${param.label_fa}» ذخیره شد.`, 'success');

  try {
    if (key === 'volume_avg_days') {
      state.volumeMap = await state.repo.getVolumeMap(normalized);
    }
    if (key === 'queue_history_days') {
      await loadDerivedData();
    }
  } catch (error) {
    showToast(storageErrorMessage(error), 'error');
  }
  recomputeAll();
  if (state.view !== 'conditions') requestViewRender();
  if (key === 'volume_avg_days') {
    const meta = state.volumeMeta;
    if (meta && Number(meta.targetDays) < normalized && isOnline()) kickVolumeJob({ force: false });
  }
  if (key === 'refresh_seconds') maybeAutoRefresh();
}

async function toggleRule(button) {
  const ruleId = button.dataset.ruleId;
  if (!ruleId) return;
  const current = state.toggles[ruleId] !== false;
  const next = !current;
  state.toggles[ruleId] = next;
  button.classList.toggle('on', next);
  button.setAttribute('aria-checked', String(next));
  button.closest('[data-rule-card]')?.classList.toggle('rule-disabled', !next);
  try {
    await state.repo.setRuleToggle(ruleId, next);
    recomputeAll();
    showToast(next ? 'قاعده فعال شد.' : 'قاعده غیرفعال شد.', 'success');
  } catch (error) {
    state.toggles[ruleId] = current;
    button.classList.toggle('on', current);
    button.setAttribute('aria-checked', String(current));
    button.closest('[data-rule-card]')?.classList.toggle('rule-disabled', current);
    showToast(storageErrorMessage(error), 'error');
  }
}

function buildStockDraft(row = null, stock = null, symbolOverride = '') {
  if (row) {
    return {
      id: row.id,
      symbol: row.symbol,
      name: row.name || resolveStock(row)?.name || '',
      ins_code: row.ins_code || resolveStock(row)?.insCode || null,
      buy_price: row.buy_price,
      sale_price: row.sale_price,
      note: row.note || '',
      pe_cond_dir: row.pe_cond_dir,
      pe_cond_pct: row.pe_cond_pct,
      pe_enabled: Boolean(row.pe_cond_dir),
    };
  }
  const symbol = symbolOverride ? normalizeSymbol(symbolOverride) : '';
  const resolved = stock || (symbol ? state.stocksBySymbol.get(symbol) : null);
  return {
    id: null,
    symbol: resolved?.symbol || symbol,
    name: resolved?.name || '',
    ins_code: resolved?.insCode || null,
    buy_price: null,
    sale_price: null,
    note: '',
    pe_cond_dir: null,
    pe_cond_pct: null,
    pe_enabled: false,
  };
}

function openStockForm({ mode = 'add', id = null, symbol = null } = {}) {
  state.ui.sheet = null;
  if (id) {
    const row = state.watchlist.find((item) => item.id === Number(id));
    if (!row) return;
    state.ui.modal = { type: 'stockForm', mode: 'edit', draft: buildStockDraft(row) };
  } else {
    if (symbol) {
      const normalized = normalizeSymbol(symbol);
      const existing = state.watchlist.find(
        (item) => normalizeSymbol(item.symbol).toLowerCase() === normalized.toLowerCase(),
      );
      if (existing) {
        state.ui.modal = { type: 'stockForm', mode: 'edit', draft: buildStockDraft(existing) };
        renderOverlays();
        showToast('این نماد از قبل در واچ‌لیست است؛ فرم ویرایش باز شد.', 'info');
        setTimeout(() => document.getElementById('stock-buy')?.focus(), 40);
        return;
      }
      const stock = state.stocksBySymbol.get(normalized) || null;
      state.ui.modal = { type: 'stockForm', mode: 'add', draft: buildStockDraft(null, stock, normalized) };
    } else {
      state.ui.modal = { type: 'stockForm', mode: 'add', draft: buildStockDraft() };
    }
  }
  renderOverlays();
  setTimeout(() => {
    const input = document.getElementById('stock-symbol');
    if (input && mode === 'add') input.focus();
  }, 40);
}

function updateSymbolSuggestions(query) {
  const container = document.getElementById('symbol-suggestions');
  if (!container) return;
  const queryText = normalizeSearchText(query);
  if (!queryText || !state.stocks.length) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const matches = [];
  for (const stock of state.stocks) {
    const symbolText = normalizeSearchText(stock.symbol);
    const nameText = normalizeSearchText(stock.name);
    if (!symbolText.includes(queryText) && !nameText.includes(queryText)) continue;
    const score =
      symbolText === queryText
        ? 0
        : symbolText.startsWith(queryText)
          ? 1
          : symbolText.includes(queryText)
            ? 2
            : 3;
    matches.push({ stock, score });
  }
  matches.sort((a, b) => a.score - b.score || a.stock.symbol.localeCompare(b.stock.symbol, 'fa'));
  const top = matches.slice(0, 8);
  if (!top.length) {
    container.innerHTML = '<div class="suggestion-empty">نمادی با این عبارت پیدا نشد.</div>';
    container.hidden = false;
    return;
  }
  container.innerHTML = top
    .map(
      ({
        stock,
      }) => `<button type="button" class="suggestion-item" role="option" data-action="pick-symbol" data-symbol="${esc(stock.symbol)}" data-ins-code="${esc(stock.insCode)}" data-name="${esc(stock.name)}">
      <strong>${esc(stock.symbol)}</strong><span>${esc(stock.name)}</span>
    </button>`,
    )
    .join('');
  container.hidden = false;
}

function updateRadarSearchUi() {
  const suggestions = document.getElementById('radar-search-suggestions');
  if (suggestions) {
    const html = renderRadarSearchSuggestions(state);
    suggestions.innerHTML = html;
    suggestions.hidden = !html;
  }
  const result = document.getElementById('radar-search-result');
  if (result) result.innerHTML = renderRadarSearchResult(state);
}

function pickRadarSearch(insCode) {
  const stock = (state.radarBase || []).find((item) => String(item.insCode) === String(insCode));
  if (!stock) return;
  state.radarSearch = { query: '', selectedInsCode: String(stock.insCode) };
  const input = document.getElementById('radar-search');
  if (input) input.value = '';
  updateRadarSearchUi();
  const result = document.getElementById('radar-search-result');
  if (result) result.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function clearRadarSearch() {
  state.radarSearch = { query: '', selectedInsCode: null };
  const input = document.getElementById('radar-search');
  if (input) input.value = '';
  updateRadarSearchUi();
}

function pickSymbol(button) {
  const input = document.getElementById('stock-symbol');
  const hint = document.getElementById('symbol-hint');
  const container = document.getElementById('symbol-suggestions');
  if (input) {
    input.value = button.dataset.symbol || '';
    input.focus();
  }
  if (hint) hint.textContent = `نماد انتخاب‌شده: ${button.dataset.name || ''}`;
  if (container) container.hidden = true;
}

function showFormError(message, focusElement = null) {
  const errorBox = document.getElementById('modal-error');
  if (errorBox) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }
  if (focusElement) focusElement.focus();
}

async function saveStockForm(form) {
  const modal = state.ui.modal;
  if (!modal || modal.type !== 'stockForm') return;
  const draft = modal.draft;
  const symbolInput = document.getElementById('stock-symbol');
  const buyInput = document.getElementById('stock-buy');
  const saleInput = document.getElementById('stock-sale');
  const noteInput = document.getElementById('stock-note');
  const peEnabledInput = document.getElementById('pe-enabled');
  const peDirInput = document.getElementById('pe-dir');
  const pePctInput = document.getElementById('pe-pct');

  const symbol = normalizeSymbol(symbolInput?.value || '');
  if (!symbol) {
    showFormError('نماد سهم را وارد کنید.', symbolInput);
    return;
  }

  const stock = state.stocksBySymbol.get(symbol) || null;
  if (state.stocks.length > 0 && !stock) {
    showFormError(
      `نماد «${symbol}» در اسنپ‌شات فعلی بازار پیدا نشد. نماد را از پیشنهادها انتخاب کنید.`,
      symbolInput,
    );
    return;
  }

  const duplicate = state.watchlist.some(
    (row) => row.id !== draft.id && normalizeSymbol(row.symbol).toLowerCase() === symbol.toLowerCase(),
  );
  if (duplicate) {
    showFormError('این نماد قبلاً به واچ‌لیست اضافه شده است.', symbolInput);
    return;
  }

  const buyParsed = parseOptionalNumber(buyInput?.value || '');
  if (!buyParsed.valid || (buyParsed.value !== null && !(buyParsed.value > 0))) {
    showFormError('قیمت هدف خرید باید عددی بزرگ‌تر از صفر باشد یا خالی بماند.', buyInput);
    return;
  }
  const saleParsed = parseOptionalNumber(saleInput?.value || '');
  if (!saleParsed.valid || (saleParsed.value !== null && !(saleParsed.value > 0))) {
    showFormError('قیمت هدف فروش باید عددی بزرگ‌تر از صفر باشد یا خالی بماند.', saleInput);
    return;
  }

  const peEnabled = Boolean(peEnabledInput?.checked);
  let peDir = null;
  let pePct = null;
  if (peEnabled) {
    peDir = peDirInput?.value === 'expensive' ? 'expensive' : 'cheaper';
    const pctParsed = parseOptionalNumber(pePctInput?.value || '');
    if (!pctParsed.valid || pctParsed.value === null || !(pctParsed.value > 0) || pctParsed.value > 1000) {
      showFormError('آستانهٔ نزدیکی به P/E صنعت باید عددی بزرگ‌تر از صفر و حداکثر ۱۰۰۰ باشد.', pePctInput);
      return;
    }
    pePct = pctParsed.value;
  }

  const item = {
    id: draft.id,
    symbol,
    ins_code: stock?.insCode ?? draft.ins_code ?? null,
    name: stock?.name ?? draft.name ?? '',
    buy_price: buyParsed.value,
    sale_price: saleParsed.value,
    note: (noteInput?.value || '').trim(),
    pe_cond_dir: peDir,
    pe_cond_pct: pePct,
  };

  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  try {
    await state.repo.saveWatchlistItem(item);
    state.watchlist = await state.repo.getWatchlist();
    state.ui.modal = null;
    renderOverlays();
    await loadDerivedData();
    recomputeAll();
    renderCurrentView();
    showToast(draft.id ? 'سهم ویرایش شد.' : 'سهم به واچ‌لیست اضافه شد.', 'success');
    state.watchlistBackoffUntil = 0;
    kickWatchlistJob({ force: false });
  } catch (error) {
    const raw = error?.message || '';
    if (/unique/i.test(raw)) {
      showFormError('این نماد قبلاً به واچ‌لیست اضافه شده است.', symbolInput);
    } else {
      showFormError(storageErrorMessage(error));
    }
    if (submitButton) submitButton.disabled = false;
  }
}

function openDeleteConfirm(id) {
  const row = state.watchlist.find((item) => item.id === Number(id));
  if (!row) return;
  state.ui.modal = { type: 'confirmDelete', row };
  renderOverlays();
}

async function confirmDelete(id) {
  try {
    await state.repo.deleteWatchlistItem(Number(id));
    state.watchlist = await state.repo.getWatchlist();
    state.ui.modal = null;
    renderOverlays();
    await loadDerivedData();
    recomputeAll();
    renderCurrentView();
    state.watchlistBackoffUntil = 0;
    showToast('سهم از واچ‌لیست حذف شد.', 'success');
  } catch (error) {
    state.ui.modal = null;
    renderOverlays();
    showToast(storageErrorMessage(error), 'error');
  }
}

function openFilterSheet() {
  state.radarDraft = createRadarDraft(state.radarState.filters, state.settings);
  state.ui.modal = null;
  state.ui.sheet = 'radarFilter';
  renderOverlays();
}

function closeOverlays() {
  state.ui.modal = null;
  state.ui.sheet = null;
  state.radarDraft = null;
  renderOverlays();
}

function resetRadarFilters() {
  state.radarState = { filters: null, sort: null, visibleCount: RADAR_PAGE_SIZE };
  state.radarDraft = null;
  state.ui.sheet = null;
  renderOverlays();
  if (state.view === 'radar') renderCurrentView();
  showToast('فیلترها و مرتب‌سازی پاک شد؛ نمایش پیش‌فرض الفبایی.', 'info');
}

function applyRadarFilterForm(_form) {
  const errorBox = document.getElementById('filter-error');
  const fail = (message) => {
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }
    return false;
  };
  if (errorBox) errorBox.hidden = true;

  const filters = {};
  for (const filter of RADAR_FILTERS) {
    const enabled = Boolean(document.getElementById(`f-${filter.id}-enabled`)?.checked);
    const value = { ...filter.defaults, enabled };
    const fields = Array.isArray(filter.fields) ? filter.fields : [];

    for (const field of fields) {
      const element = document.getElementById(`f-${filter.id}-${field.name}`);
      const label = typeof field.label_fa === 'function' ? field.label_fa(state) : field.label_fa;

      if (field.type === 'select') {
        value[field.name] = element?.value || field.options?.[0]?.value || '';
        continue;
      }
      if (field.type === 'sector') {
        value[field.name] = element?.value || '';
        continue;
      }

      const raw = element?.value ?? '';
      if (field.optional) {
        const parsed = parseOptionalNumber(raw);
        if (enabled && !parsed.valid) return fail(`«${label}» باید عددی معتبر باشد.`);
        value[field.name] = parsed.valid ? parsed.value : null;
      } else {
        const parsed = parseNumberInput(raw);
        if (enabled && !Number.isFinite(parsed)) return fail(`«${label}» باید عددی معتبر باشد.`);
        value[field.name] = Number.isFinite(parsed) ? parsed : null;
      }
    }

    const validationError =
      typeof filter.validate === 'function' ? filter.validate(value, state.settings) : null;
    if (validationError) return fail(validationError);
    filters[filter.id] = value;
  }

  const sortField = document.getElementById('filter-sort-field')?.value || '';
  const sortDir = document.getElementById('filter-sort-dir')?.value === 'desc' ? 'desc' : 'asc';
  const sort = sortField && RADAR_SORT_MAP.has(sortField) ? { field: sortField, dir: sortDir } : null;

  state.radarState = { filters, sort, visibleCount: RADAR_PAGE_SIZE };
  state.radarDraft = null;
  state.ui.sheet = null;
  renderOverlays();
  if (state.view === 'radar') renderCurrentView();
  const changeDays = Math.max(0, Math.floor(Number(filters.change_pct?.days) || 0));
  const needsChangeHistory = Boolean(filters.change_pct?.enabled || sort?.field === 'changePct');
  const builtDays = Number(state.volumeMeta?.builtDays) || 0;
  if (needsChangeHistory && changeDays > builtDays && isOnline()) {
    kickVolumeJob({ force: false, minDays: changeDays });
  }
  showToast('فیلتر و مرتب‌سازی اعمال شد.', 'success');
  return true;
}

async function runDiagnostics() {
  state.ui.diag = { status: 'loading', result: null };
  if (state.ui.modal?.type === 'diagnostics') renderOverlays();
  const result = await testDirectConnection();
  state.ui.diag = { status: 'done', result };
  if (state.ui.modal?.type === 'diagnostics') renderOverlays();
}

function openDiagnostics() {
  state.ui.sheet = null;
  state.radarDraft = null;
  state.ui.modal = { type: 'diagnostics' };
  renderOverlays();
  runDiagnostics();
}

function handleAction(actionEl) {
  const action = actionEl.dataset.action;
  switch (action) {
    case 'refresh-market':
      if (state.marketLoading) {
        showToast('به‌روزرسانی بازار در حال انجام است…', 'info');
      } else {
        refreshMarket({ manual: true, reason: 'click' });
      }
      break;
    case 'open-diagnostics':
      openDiagnostics();
      break;
    case 'retry-diagnostics':
      runDiagnostics();
      break;
    case 'close-modal':
    case 'close-sheet':
      closeOverlays();
      break;
    case 'add-stock':
      openStockForm({ mode: 'add' });
      break;
    case 'edit-stock':
      openStockForm({ mode: 'edit', id: actionEl.dataset.id });
      break;
    case 'delete-stock':
      openDeleteConfirm(actionEl.dataset.id);
      break;
    case 'confirm-delete':
      confirmDelete(actionEl.dataset.id);
      break;
    case 'add-from-radar':
      openStockForm({ mode: 'add', symbol: actionEl.dataset.symbol || '' });
      break;
    case 'pick-symbol':
      pickSymbol(actionEl);
      break;
    case 'pick-radar-search':
      pickRadarSearch(actionEl.dataset.insCode);
      break;
    case 'clear-radar-search':
      clearRadarSearch();
      break;
    case 'start-queue-backfill':
      startQueueBackfill(actionEl.dataset.insCode);
      break;
    case 'cancel-queue-backfill':
      cancelQueueBackfill();
      break;
    case 'toggle-alert-group': {
      if (!(state.ui.alertGroupOverrides instanceof Map)) state.ui.alertGroupOverrides = new Map();
      const key = actionEl.dataset.groupKey;
      if (key) {
        const currentlyOpen = actionEl.getAttribute('aria-expanded') === 'true';
        state.ui.alertGroupOverrides.set(key, !currentlyOpen);
        renderCurrentView();
      }
      break;
    }
    case 'alert-groups-all': {
      if (!(state.ui.alertGroupOverrides instanceof Map)) state.ui.alertGroupOverrides = new Map();
      const open = actionEl.dataset.mode === 'open';
      const alerts = (state.report?.alerts || []).filter(
        (alert) => alert.severity !== 'info' && !alert.important,
      );
      for (const alert of alerts) {
        const key = String(alert.insCode ?? alert.symbol ?? '');
        if (key) state.ui.alertGroupOverrides.set(key, open);
      }
      renderCurrentView();
      break;
    }
    case 'open-radar-filter':
      openFilterSheet();
      break;
    case 'reset-radar-filters':
      resetRadarFilters();
      break;
    case 'load-more-radar':
      state.radarState.visibleCount = (state.radarState.visibleCount || RADAR_PAGE_SIZE) + 50;
      if (state.view === 'radar') renderCurrentView();
      break;
    case 'toggle-rule':
      toggleRule(actionEl);
      break;
    case 'reload-app':
      window.location.reload();
      break;
    default:
      break;
  }
}

let eventsBound = false;

function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  document.addEventListener('click', (event) => {
    const navButton = event.target.closest('[data-nav]');
    if (navButton) {
      setView(navButton.dataset.nav);
      return;
    }
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    if (actionEl.tagName === 'BUTTON') event.preventDefault();
    handleAction(actionEl);
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.dataset.form === 'stock') {
      event.preventDefault();
      saveStockForm(form);
    } else if (form.dataset.form === 'radar-filter') {
      event.preventDefault();
      applyRadarFilterForm(form);
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches('[data-setting]')) {
      handleSettingChange(target);
      return;
    }
    if (target.matches('[data-pe-toggle]')) {
      document.getElementById('pe-fields')?.classList.toggle('hidden', !target.checked);
      return;
    }
    if (target.matches('[data-sort-field]')) {
      const option = RADAR_SORT_MAP.get(target.value);
      const dirSelect = document.getElementById('filter-sort-dir');
      if (dirSelect) dirSelect.value = option?.defaultDir || 'asc';
      return;
    }
    if (target.matches('input[type="checkbox"]')) {
      const group = target.closest('[data-filter-group]');
      if (group && target.id?.endsWith('-enabled')) {
        group.classList.toggle('filter-enabled', target.checked);
      }
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === 'stock-symbol') {
      updateSymbolSuggestions(target.value);
    } else if (target.id === 'radar-search') {
      state.radarSearch = {
        query: target.value,
        selectedInsCode: target.value.trim() ? null : (state.radarSearch?.selectedInsCode ?? null),
      };
      updateRadarSearchUi();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (state.ui.modal || state.ui.sheet)) {
      closeOverlays();
    }
  });

  window.addEventListener('online', () => {
    state.offline = false;
    state.now = new Date();
    state.lastStatusCheckAt = 0;
    if (!hasOpenOverlay()) renderHeader();
    requestViewRender();
    showToast('اتصال اینترنت برقرار شد.', 'success');
    refreshMarket({ manual: false, reason: 'online' });
  });

  window.addEventListener('offline', () => {
    state.offline = true;
    state.liveOpen = false;
    if (!hasOpenOverlay()) renderHeader();
    requestViewRender();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      state.now = new Date();
      state.lastStatusCheckAt = 0;
      if (!hasOpenOverlay()) renderHeader();
      checkMarketStatusLight();
      maybeRetryOfficialDaily();
      maybeAutoRefresh();
    }
  });
}

export async function startApp() {
  bindEvents();
  try {
    const db = new DbClient();
    const storageOverride = new URLSearchParams(window.location.search).get('storage');
    const info = await db.init(wasmUrl, { storage: storageOverride === 'indexeddb' ? 'indexeddb' : 'auto' });
    state.db = db;
    state.repo = new Repository(db);
    state.storage = info.storage;
    state.sqliteVersion = info.sqliteVersion;
    await state.repo.initializeDefaults();
    try {
      if (navigator.storage?.persist) await navigator.storage.persist();
    } catch {
      // Storage persistence is best-effort.
    }
    state.now = new Date();
    state.offline = !isOnline();
    await loadLocalState();
    state.ready = true;
    renderShell();
    renderAll();
    state.marketStatus = fallbackLocalStatus(state.now);
    startTimers();

    if (isOnline()) {
      refreshMarket({ manual: false, reason: 'boot' });
    } else {
      renderHeader();
      if (state.view === 'daily' || state.view === 'radar') renderCurrentView();
    }
  } catch (error) {
    console.error(error);
    state.fatalError = storageErrorMessage(error);
    renderFatalError();
  }
}
