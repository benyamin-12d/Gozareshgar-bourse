import { afterEach, describe, expect, it } from 'vitest';
import * as contracts from '../src/app/contracts.js';
import { createHarness } from './helpers/appHarness.js';

const METHOD_SURFACES = {
  store: ['getState', 'setState', 'mutate', 'update', 'subscribe'],
  core: [
    'isOnline',
    'isFreshToday',
    'storageErrorMessage',
    'runPool',
    'setStocks',
    'resolveStock',
    'getSessionDate',
    'resolveWatchlistInsCode',
    'getServerTradeDate',
    'fallbackLocalStatus',
    'getSessionCloses',
    'getQueueWindow',
    'queueStatsKey',
    'markStaleOpenStatus',
    'computeLiveOpen',
  ],
  recompute: [
    'resolveVolumeStat',
    'resolveSessionCloses',
    'recomputeReport',
    'recomputeRadar',
    'recomputeAll',
  ],
  market: ['checkMarketStatusLight', 'refreshMarket', 'kickDerivedJobs'],
  session: [
    'applyDisplaySession',
    'loadLocalState',
    'resolveSessionTargetDate',
    'ensureDailySession',
    'ensureTradingDates',
    'fetchMissingClosingStocks',
    'hasOfficialDailySession',
    'isCompleteDailySession',
    'statesHaveStocks',
    'maybeRetryOfficialDaily',
    'scheduleDailyRetry',
  ],
  catalog: [
    'saveInstrumentCatalog',
    'scheduleCatalogPersist',
    'mergeStocksIntoCatalog',
    'stocksWithHaltedCatalog',
    'kickCatalogJob',
    'runCatalogJob',
  ],
  watchlist: [
    'resolveWatchlistIdentity',
    'loadDerivedData',
    'watchlistNeedsWork',
    'kickWatchlistJob',
    'runWatchlistJob',
    'resetWatchlistCooldown',
  ],
  sector: ['persistSector', 'collectSectorGroups', 'kickSectorJob'],
  volume: ['kickVolumeJob', 'runVolumeJob'],
  queue: [
    'syncQueueObservations',
    'syncQueueObservationsForWatchlist',
    'updateQueueBackfillUi',
    'handleQueueBackfillMessage',
    'finishQueueBackfill',
    'startQueueBackfill',
    'cancelQueueBackfill',
  ],
  maintenance: ['runCacheRetention'],
  view: [
    'renderShell',
    'renderHeader',
    'renderNav',
    'hasOpenOverlay',
    'ensureRadarReady',
    'renderCurrentView',
    'requestViewRender',
    'renderOverlays',
    'renderAll',
    'updateJobStatus',
    'showToast',
    'renderFatalError',
    'setView',
    'maybeAutoRefresh',
    'startTimers',
    'announce',
  ],
  actions: [
    'bindEvents',
    'handleAction',
    'formatSettingInput',
    'handleSettingChange',
    'toggleRule',
    'buildStockDraft',
    'openStockForm',
    'updateSymbolSuggestions',
    'updateRadarSearchUi',
    'pickRadarSearch',
    'clearRadarSearch',
    'pickSymbol',
    'showFormError',
    'saveStockForm',
    'openDeleteConfirm',
    'confirmDelete',
    'openFilterSheet',
    'closeOverlays',
    'resetRadarFilters',
    'applyRadarFilterForm',
    'runDiagnostics',
    'copyDiagnostics',
    'openDiagnostics',
    'exportBackup',
    'openBackupImport',
    'loadBackupFile',
    'toggleBackupReplace',
    'confirmBackupImport',
  ],
};

describe('app contracts', () => {
  let harness = null;
  afterEach(async () => {
    if (harness) {
      try {
        await harness.db.close();
      } catch {
        // ignore
      }
      harness = null;
    }
  });

  it('factory surfaces match documented contracts', async () => {
    harness = await createHarness();
    const targets = { store: harness.store, ...harness.services };
    for (const [name, methods] of Object.entries(METHOD_SURFACES)) {
      const target = targets[name];
      expect(target, name).toBeTruthy();
      for (const method of methods) {
        expect(typeof target[method], `${name}.${method}`).toBe('function');
      }
    }
    const runner = harness.services.maintenance.runner;
    expect(typeof runner.run).toBe('function');
    expect(typeof runner.setProgress).toBe('function');
    expect(typeof runner.resetCooldown).toBe('function');
    expect(harness.services.maintenance.runner).toBeTruthy();
    expect(harness.services.view.focusManager).toBeTruthy();
    expect(typeof harness.services.view.scheduler.request).toBe('function');
    expect(typeof harness.services.view.scheduler.flush).toBe('function');
    expect(typeof harness.services.view.scheduler.cancel).toBe('function');
    expect(Object.keys(contracts)).toEqual([]);
  });
});
