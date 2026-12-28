import {
  CATALOG_VERSION,
  buildHaltedStockFromInfo,
  catalogEntryNeedsRefresh,
  compactCatalogStock,
  isHaltedState,
  isOrdinaryInstrumentInfo,
  latestInstrumentStates,
  looksLikeOrdinaryHaltedCandidate,
  selectHaltedCatalogExtras,
} from '../../domain/catalog.js';
import { isSameTehranDay } from '../../domain/marketTime.js';
import { normalizeInstrumentInfo, normalizePriceHistory, normalizeSymbol } from '../../domain/normalize.js';
import { createJobRunner } from '../jobRunner.js';
import { CATALOG_JOB } from '../jobConfig.js';

export function createCatalogService(deps) {
  const {
    store,
    state,
    api,
    runPool,
    isOnline,
    applyDisplaySession,
    resolveWatchlistIdentity,
    loadDerivedData,
    recomputeAll,
    kickWatchlistJob,
    renderHeader,
    requestViewRender,
  } = deps;

  const runner = createJobRunner({
    name: 'catalog',
    failureCooldownMs: CATALOG_JOB.failureCooldownMs,
    onActivityChange: (active) => {
      if (!active) store.setState({ jobs: { ...state.jobs, catalog: null } });
    },
  });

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
    store.setState({
      catalogMeta: { ...state.catalogMeta, updatedAt, version: CATALOG_VERSION },
      catalogDirty: false,
    });
  }

  function scheduleCatalogPersist() {
    if (state.catalogPersistTimer) return;
    const timer = setTimeout(() => {
      store.setState({ catalogPersistTimer: null });
      saveInstrumentCatalog().catch(() => {});
    }, CATALOG_JOB.persistDebounceMs);
    store.setState({ catalogPersistTimer: timer });
  }

  function mergeStocksIntoCatalog(stocks) {
    if (!Array.isArray(stocks) || stocks.length === 0) return false;
    let changed = false;
    const updates = new Map();
    const watchCodes = new Set(
      state.watchlist.filter((row) => row.ins_code).map((row) => String(row.ins_code)),
    );
    const watchSymbols = new Set(state.watchlist.map((row) => normalizeSymbol(row.symbol)));
    for (const stock of stocks) {
      if (!stock?.insCode || !stock.symbol) continue;
      const code = String(stock.insCode);
      const prev = updates.get(code) || state.instrumentCatalog.get(code);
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
      updates.set(code, entry);
    }
    if (updates.size > 0) {
      store.mutate((draft) => {
        for (const [code, entry] of updates) draft.instrumentCatalog.set(code, entry);
        if (changed) draft.catalogDirty = true;
      });
    }
    if (changed) {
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

  function createCatalogTask() {
    return async (ctx) => {
      if (!state.ready || !state.repo || !isOnline()) return;
      try {
        await runCatalogJob({ force: Boolean(ctx.options.force) });
      } catch (error) {
        console.warn('Catalog job failed; retry postponed', error);
        throw error;
      }
    };
  }

  function kickCatalogJob({ force = false } = {}) {
    if (state.jobs.catalog) {
      if (force) {
        runner.run(createCatalogTask(), {
          force: true,
          delayMs: CATALOG_JOB.initialDelayMs,
        });
      }
      return state.jobs.catalog;
    }
    if (runner.running) return Promise.resolve();
    if (!state.ready || !state.repo || !isOnline()) return Promise.resolve();
    if (
      !force &&
      Number(state.catalogMeta?.version) === CATALOG_VERSION &&
      state.catalogMeta?.scannedAt &&
      isSameTehranDay(state.catalogMeta.scannedAt, state.now)
    ) {
      return Promise.resolve();
    }
    const job = runner.run(createCatalogTask(), {
      force,
      delayMs: CATALOG_JOB.initialDelayMs,
    });
    if (runner.running) {
      store.setState({ jobs: { ...state.jobs, catalog: job } });
    }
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
          store.mutate((draft) => {
            draft.instrumentInfo.set(code, info);
          });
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
      const compact = compactCatalogStock(stock);
      store.mutate((draft) => {
        draft.instrumentCatalog.set(code, compact);
      });
      return false;
    };

    const failedCandidates = [];
    await runPool(candidates, 2, async (item) => {
      const retry = await refreshCandidate(item);
      if (retry) failedCandidates.push(item);
    });
    if (failedCandidates.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, CATALOG_JOB.retryDelayMs));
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

    store.setState({ catalogMeta: { ...state.catalogMeta, scannedAt: new Date().toISOString() } });
    await saveInstrumentCatalog();

    if (state.activeDisplay) {
      applyDisplaySession(state.activeDisplay);
      await resolveWatchlistIdentity();
      await loadDerivedData();
      // کاتالوگ، فهرست سهام (متوقف‌ها) را تغییر می‌دهد؛ رادار باید یک‌بار از نو ساخته شود.
      store.setState({ radarBase: [] });
      recomputeAll();
      void kickWatchlistJob({ force: false });
      renderHeader();
      requestViewRender();
    }
  }
  return {
    saveInstrumentCatalog,
    scheduleCatalogPersist,
    mergeStocksIntoCatalog,
    stocksWithHaltedCatalog,
    kickCatalogJob,
    runCatalogJob,
  };
}
