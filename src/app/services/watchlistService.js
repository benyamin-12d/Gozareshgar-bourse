import { detectQueue, getBasisPrice } from '../../domain/metrics.js';
import { getTehranCompact } from '../../domain/marketTime.js';
import {
  normalizeClientHistory,
  normalizeClientToday,
  normalizeInstrumentInfo,
  normalizePriceHistory,
} from '../../domain/normalize.js';
import { createJobRunner } from '../jobRunner.js';
import { WATCHLIST_JOB } from '../jobConfig.js';

const MAX_PRICE_HISTORY_ROWS = 120;

export function createWatchlistService(deps) {
  const {
    store,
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

  const runner = createJobRunner({
    name: 'watchlist',
    failureCooldownMs: WATCHLIST_JOB.failureCooldownMs,
    initialProgress: { running: false, done: 0, total: 0, message: '', error: null },
    onChange: (progress) => {
      store.setState({
        watchlistJob: {
          running: progress.running,
          done: progress.done,
          total: progress.total,
          message: progress.message || '',
          error: progress.error,
        },
      });
      updateJobStatus();
    },
    onActivityChange: (active) => {
      if (!active) store.setState({ jobs: { ...state.jobs, watchlist: null } });
    },
  });

  async function resolveWatchlistIdentity() {
    for (const row of state.watchlist) {
      const stock = resolveStock(row);
      if (!stock) continue;
      if (row.ins_code !== stock.insCode || row.name !== stock.name) {
        store.mutate((draft) => {
          const target = draft.watchlist.find((item) => item.id === row.id);
          if (target) {
            target.ins_code = stock.insCode;
            target.name = stock.name;
          }
        });
        await state.repo.updateWatchlistIdentity(row.id, { insCode: stock.insCode, name: stock.name });
      }
    }
  }

  async function loadDerivedData() {
    store.mutate((draft) => {
      draft.queueStats.clear();
      draft.queueCoverage.clear();
    });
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
        store.mutate((draft) => {
          draft.queueCoverage.set(code, {
            total: window.total,
            cached,
            missing: window.total - cached,
          });
        });
      } else {
        store.mutate((draft) => {
          draft.queueCoverage.set(code, { total: 0, cached: 0, missing: 0 });
        });
      }
      const info = state.instrumentInfo.get(stock.insCode) || null;
      const queue = detectQueue(stock, info);
      if (!queue.active) continue;
      if (window.total === 0 || window.startDate === null) {
        store.mutate((draft) => {
          draft.queueStats.set(queueStatsKey(code, queue.side, sessionDate, null), {
            avgVolume: 0,
            count: 0,
          });
        });
        continue;
      }
      const key = queueStatsKey(code, queue.side, sessionDate, window.startDate);
      const stats = await state.repo.getQueueStats(code, queue.side, sessionDate, window.startDate);
      store.mutate((draft) => {
        draft.queueStats.set(key, stats);
      });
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

  function resetWatchlistCooldown() {
    runner.resetCooldown();
  }

  function createWatchlistTask() {
    return async (ctx) => {
      const force = Boolean(ctx.options.force);
      if (!state.ready || !state.repo || !isOnline()) return 'skipped';
      if (!state.watchlist.length || !state.stocks.length) return 'skipped';
      if (!force && !watchlistNeedsWork()) return 'skipped';
      try {
        const lastError = await runWatchlistJobInternal(force, ctx);
        ctx.setProgress({ message: '' });
        if (lastError) {
          const error = new Error(lastError);
          /** @type {any} */ (error).preserveWatchlistError = true;
          throw error;
        }
      } catch (error) {
        ctx.setProgress({ message: '' });
        if (!(/** @type {any} */ (error)?.preserveWatchlistError)) {
          const message = toPersianErrorMessage(error);
          store.mutate((draft) => {
            draft.derivedErrors.watchlist = message;
          });
          throw new Error(message);
        }
        throw error;
      }
      return 'ok';
    };
  }

  function kickWatchlistJob({ force = false, resetCooldown = false } = {}) {
    if (resetCooldown) resetWatchlistCooldown();
    if (state.jobs.watchlist) {
      runner.run(createWatchlistTask(), { force });
      return state.jobs.watchlist;
    }
    if (runner.running) return Promise.resolve();
    if (!state.ready || !state.repo || !isOnline()) return Promise.resolve();
    if (!state.watchlist.length || !state.stocks.length) return Promise.resolve();
    if (!force && !watchlistNeedsWork()) return Promise.resolve();

    const job = runner.run(createWatchlistTask(), { force });
    if (runner.running) {
      store.setState({ jobs: { ...state.jobs, watchlist: job } });
    }
    return job;
  }

  async function runWatchlistJobInternal(force, progress) {
    const rows = state.watchlist
      .map((row) => ({ row, stock: resolveStock(row) }))
      .filter((item) => item.stock);
    if (!rows.length) return null;

    const total = rows.length * 2;
    store.mutate((draft) => {
      draft.derivedErrors.watchlist = null;
    });
    progress.setProgress({
      done: 0,
      total,
      message: 'در حال دریافت اطلاعات سهم‌ها و P/E صنعت…',
      error: null,
    });

    let done = 0;
    let lastError = null;
    const bump = (phase) => {
      done += 1;
      progress.setProgress({
        done,
        message:
          phase === 'info'
            ? 'در حال دریافت اطلاعات سهم‌ها و P/E صنعت…'
            : 'در حال دریافت سرانهٔ حقیقی و تاریخچهٔ قیمت…',
      });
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
            store.mutate((draft) => {
              draft.instrumentInfo.set(insCode, info);
            });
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
          const entry = {
            tradeDate: Number(sessionDate),
            records,
            fetchedAt: nowIso,
            updatedAt: nowIso,
          };
          store.mutate((draft) => {
            draft.flowCache.set(insCode, entry);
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
            const entry = { rows: priceRows, updatedAt: nowIso };
            store.mutate((draft) => {
              draft.priceCache.set(insCode, entry);
            });
          }
        } catch (error) {
          lastError = toPersianErrorMessage(error);
        }
      }

      bump('analysis');
    });

    if (lastError) {
      store.mutate((draft) => {
        draft.derivedErrors.watchlist = `برخی اطلاعات تکمیلی واچ‌لیست دریافت نشد: ${lastError}`;
      });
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
    requestViewRender();
    return lastError;
  }

  async function runWatchlistJob(force) {
    const lastError = await runWatchlistJobInternal(force, {
      setProgress: (patch) => {
        store.setState({ watchlistJob: { ...state.watchlistJob, ...patch } });
        updateJobStatus();
      },
    });
    const done = state.watchlistJob?.done || 0;
    const total = state.watchlistJob?.total || 0;
    store.setState({
      watchlistJob: { running: false, done, total, message: '', error: lastError },
    });
    updateJobStatus();
  }

  return {
    resolveWatchlistIdentity,
    loadDerivedData,
    watchlistNeedsWork,
    kickWatchlistJob,
    runWatchlistJob,
    resetWatchlistCooldown,
  };
}
