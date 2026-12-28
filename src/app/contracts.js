/**
 * Service contracts for the Bourse PWA app layer.
 *
 * Factory return surfaces (verified against each factory):
 * - createCore({ store, state, isOnline }) -> { isOnline, isFreshToday, storageErrorMessage,
 *     runPool, setStocks, resolveStock, getSessionDate, resolveWatchlistInsCode,
 *     getServerTradeDate, fallbackLocalStatus, getSessionCloses, getQueueWindow,
 *     queueStatsKey, markStaleOpenStatus, computeLiveOpen }
 * - createRecompute({ store, state, core }) -> { resolveVolumeStat, resolveSessionCloses,
 *     recomputeReport, recomputeRadar, recomputeAll }
 * - createMarketService(deps) -> { checkMarketStatusLight, refreshMarket, kickDerivedJobs }
 * - createSessionService(deps) -> { applyDisplaySession, loadLocalState, resolveSessionTargetDate,
 *     ensureDailySession, ensureTradingDates, fetchMissingClosingStocks, hasOfficialDailySession,
 *     isCompleteDailySession, statesHaveStocks, maybeRetryOfficialDaily, scheduleDailyRetry }
 * - createCatalogService(deps) -> { saveInstrumentCatalog, scheduleCatalogPersist,
 *     mergeStocksIntoCatalog, stocksWithHaltedCatalog, kickCatalogJob, runCatalogJob }
 * - createWatchlistService(deps) -> { resolveWatchlistIdentity, loadDerivedData, watchlistNeedsWork,
 *     kickWatchlistJob, runWatchlistJob, resetWatchlistCooldown }
 * - createSectorService(deps) -> { persistSector, collectSectorGroups, kickSectorJob }
 * - createVolumeService(deps) -> { kickVolumeJob, runVolumeJob }
 * - createQueueService(deps) -> { syncQueueObservations, syncQueueObservationsForWatchlist,
 *     updateQueueBackfillUi, handleQueueBackfillMessage, finishQueueBackfill, startQueueBackfill,
 *     cancelQueueBackfill }
 * - createMaintenanceService({ store?, state, now?, clock? }) -> { runCacheRetention, runner }
 *   (store is accepted for DI uniformity; retention only reads state and prunes repo)
 * - createViewService(deps) -> { renderShell, renderHeader, renderNav, hasOpenOverlay,
 *     ensureRadarReady, renderCurrentView, requestViewRender, renderOverlays, renderAll,
 *     updateJobStatus, showToast, renderFatalError, setView, maybeAutoRefresh, startTimers,
 *     announce, focusManager, scheduler }
 * - createActionsService(deps) -> { bindEvents, handleAction, formatSettingInput,
 *     handleSettingChange, toggleRule, buildStockDraft, openStockForm, updateSymbolSuggestions,
 *     updateRadarSearchUi, pickRadarSearch, clearRadarSearch, pickSymbol, showFormError,
 *     saveStockForm, openDeleteConfirm, confirmDelete, openFilterSheet, closeOverlays,
 *     resetRadarFilters, applyRadarFilterForm, runDiagnostics, copyDiagnostics, openDiagnostics,
 *     exportBackup, openBackupImport, loadBackupFile, toggleBackupReplace, confirmBackupImport }
 * - createStore(initialState) -> { getState, setState, mutate, update, subscribe }
 * - createJobRunner(options) -> { name, running, active, progress, lastError, lastSuccessAt,
 *     lastErrorAt, cooldownUntil, setProgress, run, resetCooldown }
 * - createRenderScheduler(options) -> { request, flush, cancel, pending, scheduled }
 * - createTabCoordinator(deps) -> { start, stop, requestTakeover, getState, tabId }
 * - createAppServices({ store, api?, createWorker?, isOnline? }) -> { store, state, core,
 *     recompute, catalog, session, watchlist, queue, sector, volume, view, market, actions,
 *     maintenance }
 *
 * Dependency injection for startApp:
 * - createDbClient, createRepository, api, isOnline, coordinator.
 * - DOM/platform globals (window, document, navigator) remain browser-based; only the
 *   dependencies above are injected.
 */
export {};
