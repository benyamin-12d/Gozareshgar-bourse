import { detectQueue, getBasisPrice } from '../../domain/metrics.js';
import { getTehranCompact } from '../../domain/marketTime.js';
import {
  normalizeClientHistory,
  normalizeClientToday,
  normalizeInstrumentInfo,
  normalizePriceHistory,
} from '../../domain/normalize.js';

const MAX_PRICE_HISTORY_ROWS = 120;

export function createWatchlistService(deps) {
  const {
    state,
    api,
    toPersianErrorMessage,
    isOnline,
    isFreshToday,
    runPool,
    resolveStock,
    getServerTradeDate,
    getSessionDate,
    getQueueWindow,
    queueStatsKey,
    persistSector,
    syncQueueObservations,
    ensureTradingDates,
    fetchMissingClosingStocks,
    applyDisplaySession,
    resolveSessionTargetDate,
    hasOfficialDailySession,
    recomputeAll,
    requestViewRender,
    updateJobStatus,
  } = deps;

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
        if (pending && isOnline() && state.ready) void kickWatchlistJob({ force: false });
      });
    state.jobs.watchlist = job;
    return job;
  }

  async function runWatchlistJob(force) {
    const rows = state.watchlist
      .map((row) => ({ row, stock: resolveStock(row) }))
      .filter((item) => item.stock);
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
  return {
    resolveWatchlistIdentity,
    loadDerivedData,
    watchlistNeedsWork,
    kickWatchlistJob,
    runWatchlistJob,
  };
}
