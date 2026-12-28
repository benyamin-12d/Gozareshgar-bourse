import { api as defaultApi, toPersianErrorMessage } from '../api.js';
import { renderQueueHistoryControl } from '../ui/dailyView.js';
import { createActionsService } from './actions.js';
import { createCore } from './core.js';
import { createRecompute } from './recompute.js';
import { createCatalogService } from './services/catalogService.js';
import { createMaintenanceService } from './services/maintenanceService.js';
import { createMarketService } from './services/marketService.js';
import { createQueueService } from './services/queueService.js';
import { createSectorService } from './services/sectorService.js';
import { createSessionService } from './services/sessionService.js';
import { createVolumeService } from './services/volumeService.js';
import { createWatchlistService } from './services/watchlistService.js';
import { createViewService } from './view.js';

/**
 * سیم‌کشی سرویس‌ها با ارجاع‌های تنبل (late-bound) تا چرخه‌های بین سرویس‌ها امن باشد.
 * تست‌ها می‌توانند store/api/workerFactory جعلی تزریق کنند.
 */
/**
 * @param {{store: any, api?: any, createWorker?: () => any, isOnline?: () => boolean}} options
 * @returns {Record<string, any>}
 */
export function createAppServices({ store, api = defaultApi, createWorker, isOnline }) {
  const state = store.getState();
  const core = createCore({ store, state, isOnline });
  const recompute = createRecompute({ store, state, core });
  /** @type {Record<string, any>} */
  const svc = {};

  const catalog = createCatalogService({
    store,
    state,
    api,
    runPool: core.runPool,
    isOnline: core.isOnline,
    applyDisplaySession: (...args) => svc.session.applyDisplaySession(...args),
    resolveWatchlistIdentity: (...args) => svc.watchlist.resolveWatchlistIdentity(...args),
    loadDerivedData: (...args) => svc.watchlist.loadDerivedData(...args),
    recomputeAll: recompute.recomputeAll,
    kickWatchlistJob: (...args) => svc.watchlist.kickWatchlistJob(...args),
    renderHeader: (...args) => svc.view.renderHeader(...args),
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
  });
  svc.catalog = catalog;

  const session = createSessionService({
    store,
    state,
    api,
    runPool: core.runPool,
    isOnline: core.isOnline,
    resolveStock: core.resolveStock,
    resolveWatchlistInsCode: core.resolveWatchlistInsCode,
    setStocks: core.setStocks,
    fallbackLocalStatus: core.fallbackLocalStatus,
    mergeStocksIntoCatalog: catalog.mergeStocksIntoCatalog,
    stocksWithHaltedCatalog: catalog.stocksWithHaltedCatalog,
    resolveWatchlistIdentity: (...args) => svc.watchlist.resolveWatchlistIdentity(...args),
    loadDerivedData: (...args) => svc.watchlist.loadDerivedData(...args),
    recomputeAll: recompute.recomputeAll,
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
  });
  svc.session = session;

  const watchlist = createWatchlistService({
    store,
    state,
    api,
    toPersianErrorMessage,
    isOnline: core.isOnline,
    isFreshToday: core.isFreshToday,
    runPool: core.runPool,
    resolveStock: core.resolveStock,
    getServerTradeDate: core.getServerTradeDate,
    getSessionDate: core.getSessionDate,
    getQueueWindow: core.getQueueWindow,
    queueStatsKey: core.queueStatsKey,
    persistSector: (...args) => svc.sector.persistSector(...args),
    syncQueueObservations: (...args) => svc.queue.syncQueueObservations(...args),
    syncQueueObservationsForWatchlist: (...args) => svc.queue.syncQueueObservationsForWatchlist(...args),
    ensureTradingDates: session.ensureTradingDates,
    fetchMissingClosingStocks: session.fetchMissingClosingStocks,
    applyDisplaySession: session.applyDisplaySession,
    resolveSessionTargetDate: session.resolveSessionTargetDate,
    hasOfficialDailySession: session.hasOfficialDailySession,
    recomputeAll: recompute.recomputeAll,
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
    updateJobStatus: (...args) => svc.view.updateJobStatus(...args),
  });
  svc.watchlist = watchlist;

  const queue = createQueueService({
    store,
    state,
    api,
    isOnline: core.isOnline,
    storageErrorMessage: core.storageErrorMessage,
    getSessionDate: core.getSessionDate,
    getQueueWindow: core.getQueueWindow,
    resolveStock: core.resolveStock,
    loadDerivedData: watchlist.loadDerivedData,
    recomputeAll: recompute.recomputeAll,
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
    showToast: (...args) => svc.view.showToast(...args),
    toPersianErrorMessage,
    renderQueueHistoryControl,
    createWorker,
    canUseWorker: createWorker ? () => true : undefined,
    queueBackfillUrls:
      typeof api.queueBackfillUrls === 'function'
        ? (insCode, date) => api.queueBackfillUrls(insCode, date)
        : undefined,
  });
  svc.queue = queue;

  const sector = createSectorService({
    store,
    state,
    api,
    runPool: core.runPool,
    isOnline: core.isOnline,
    isFreshToday: core.isFreshToday,
    recomputeAll: recompute.recomputeAll,
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
    updateJobStatus: (...args) => svc.view.updateJobStatus(...args),
    toPersianErrorMessage,
  });
  svc.sector = sector;

  const volume = createVolumeService({
    store,
    state,
    api,
    runPool: core.runPool,
    isOnline: core.isOnline,
    ensureTradingDates: session.ensureTradingDates,
    recomputeAll: recompute.recomputeAll,
    requestViewRender: (...args) => svc.view.requestViewRender(...args),
    updateJobStatus: (...args) => svc.view.updateJobStatus(...args),
    showToast: (...args) => svc.view.showToast(...args),
    toPersianErrorMessage,
  });
  svc.volume = volume;

  const view = createViewService({
    store,
    state,
    isOnline: core.isOnline,
    fallbackLocalStatus: core.fallbackLocalStatus,
    recomputeRadar: recompute.recomputeRadar,
    refreshMarket: (...args) => svc.market.refreshMarket(...args),
    checkMarketStatusLight: (...args) => svc.market.checkMarketStatusLight(...args),
    maybeRetryOfficialDaily: session.maybeRetryOfficialDaily,
    kickWatchlistJob: watchlist.kickWatchlistJob,
    kickSectorJob: sector.kickSectorJob,
    kickVolumeJob: volume.kickVolumeJob,
  });
  svc.view = view;

  const market = createMarketService({
    store,
    state,
    api,
    isOnline: core.isOnline,
    fallbackLocalStatus: core.fallbackLocalStatus,
    markStaleOpenStatus: core.markStaleOpenStatus,
    computeLiveOpen: core.computeLiveOpen,
    toPersianErrorMessage,
    showToast: view.showToast,
    renderHeader: view.renderHeader,
    requestViewRender: view.requestViewRender,
    hasOpenOverlay: view.hasOpenOverlay,
    statesHaveStocks: session.statesHaveStocks,
    mergeStocksIntoCatalog: catalog.mergeStocksIntoCatalog,
    ensureTradingDates: session.ensureTradingDates,
    ensureDailySession: session.ensureDailySession,
    fetchMissingClosingStocks: session.fetchMissingClosingStocks,
    hasOfficialDailySession: session.hasOfficialDailySession,
    resolveSessionTargetDate: session.resolveSessionTargetDate,
    scheduleDailyRetry: session.scheduleDailyRetry,
    applyDisplaySession: session.applyDisplaySession,
    resolveWatchlistIdentity: watchlist.resolveWatchlistIdentity,
    syncQueueObservationsForWatchlist: queue.syncQueueObservationsForWatchlist,
    loadDerivedData: watchlist.loadDerivedData,
    recomputeAll: recompute.recomputeAll,
    kickWatchlistJob: watchlist.kickWatchlistJob,
    kickSectorJob: sector.kickSectorJob,
    kickVolumeJob: volume.kickVolumeJob,
    kickCatalogJob: catalog.kickCatalogJob,
  });
  svc.market = market;

  const actions = createActionsService({
    store,
    state,
    storageErrorMessage: core.storageErrorMessage,
    resolveStock: core.resolveStock,
    loadDerivedData: watchlist.loadDerivedData,
    loadLocalState: session.loadLocalState,
    recomputeAll: recompute.recomputeAll,
    renderOverlays: view.renderOverlays,
    renderCurrentView: view.renderCurrentView,
    renderHeader: view.renderHeader,
    requestViewRender: view.requestViewRender,
    showToast: view.showToast,
    setView: view.setView,
    hasOpenOverlay: view.hasOpenOverlay,
    isOnline: core.isOnline,
    refreshMarket: market.refreshMarket,
    checkMarketStatusLight: market.checkMarketStatusLight,
    maybeRetryOfficialDaily: session.maybeRetryOfficialDaily,
    maybeAutoRefresh: view.maybeAutoRefresh,
    kickWatchlistJob: watchlist.kickWatchlistJob,
    resetWatchlistCooldown: watchlist.resetWatchlistCooldown,
    kickVolumeJob: volume.kickVolumeJob,
    startQueueBackfill: queue.startQueueBackfill,
    cancelQueueBackfill: queue.cancelQueueBackfill,
  });
  svc.actions = actions;

  const maintenance = createMaintenanceService({ store, state });
  svc.maintenance = maintenance;

  return { store, state, core, recompute, ...svc };
}
