/**
 * Service contracts and events for the Bourse PWA app layer.
 *
 * Service factories (see src/app/services/*):
 * - createMarketService(deps) -> { checkMarketStatusLight, refreshMarket, kickDerivedJobs }
 * - createSessionService(deps) -> { applyDisplaySession, loadLocalState, resolveSessionTargetDate,
 *     ensureDailySession, ensureTradingDates, fetchMissingClosingStocks, hasOfficialDailySession,
 *     isCompleteDailySession, maybeRetryOfficialDaily, scheduleDailyRetry }
 * - createCatalogService(deps) -> { saveInstrumentCatalog, scheduleCatalogPersist, mergeStocksIntoCatalog,
 *     stocksWithHaltedCatalog, kickCatalogJob, runCatalogJob }
 * - createWatchlistService(deps) -> { resolveWatchlistIdentity, loadDerivedData, watchlistNeedsWork,
 *     kickWatchlistJob, runWatchlistJob }
 * - createSectorService(deps) -> { persistSector, collectSectorGroups, kickSectorJob }
 * - createVolumeService(deps) -> { kickVolumeJob, runVolumeJob }
 * - createQueueService(deps) -> { syncQueueObservations, syncQueueObservationsForWatchlist,
 *     updateQueueBackfillUi, handleQueueBackfillMessage, finishQueueBackfill, startQueueBackfill,
 *     cancelQueueBackfill }
 * - createRecompute({ state, core }) -> { resolveVolumeStat, resolveSessionCloses, recomputeReport,
 *     recomputeRadar, recomputeAll }
 * - createViewService(deps) -> { renderShell, renderHeader, renderNav, hasOpenOverlay, ensureRadarReady,
 *     renderCurrentView, requestViewRender, renderOverlays, renderAll, updateJobStatus, showToast,
 *     renderFatalError, setView, maybeAutoRefresh, startTimers }
 * - createActionsService(deps) -> { bindEvents, handleAction, ...action handlers }
 * - createJobRunner(options) -> { run, setProgress, running, progress, lastError, cooldownUntil, resetCooldown }
 * - createRenderScheduler(options) -> { request, flush, cancel, pending, scheduled }
 * - createTabCoordinator(deps) -> { start, requestTakeover, release, role, state }
 *
 * Platform dependencies injected into startApp:
 * - api, createDbClient, createRepository, now, window, document, navigator.
 */
export const SERVICE_NAMES = Object.freeze([
  'market',
  'session',
  'catalog',
  'watchlist',
  'sector',
  'volume',
  'queue',
]);
