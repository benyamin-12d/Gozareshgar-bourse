import { getTehranCompact, resolveMarketStatus } from '../../domain/marketTime.js';
import { normalizeIndexOverview, normalizeMarketWatch } from '../../domain/normalize.js';
import { selectSessionDisplay } from '../../domain/session.js';

export function createMarketService(deps) {
  const {
    state,
    api,
    isOnline,
    fallbackLocalStatus,
    markStaleOpenStatus,
    computeLiveOpen,
    toPersianErrorMessage,
    showToast,
    renderHeader,
    requestViewRender,
    hasOpenOverlay,
    statesHaveStocks,
    mergeStocksIntoCatalog,
    ensureTradingDates,
    ensureDailySession,
    fetchMissingClosingStocks,
    hasOfficialDailySession,
    resolveSessionTargetDate,
    scheduleDailyRetry,
    applyDisplaySession,
    resolveWatchlistIdentity,
    syncQueueObservationsForWatchlist,
    loadDerivedData,
    recomputeAll,
    kickWatchlistJob,
    kickSectorJob,
    kickVolumeJob,
    kickCatalogJob,
  } = deps;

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
          void refreshMarket({ manual: false, reason: 'session-open' });
        } else if (!liveOpen && wasLiveOpen) {
          void refreshMarket({ manual: false, reason: 'session-close' });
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
    void kickWatchlistJob({ force });
    void kickSectorJob({ force: false });
    void kickVolumeJob({ force: false });
    const catalogForce = Boolean(state.catalogForcePending);
    state.catalogForcePending = false;
    void kickCatalogJob({ force: catalogForce });
  }
  return { checkMarketStatusLight, refreshMarket, kickDerivedJobs };
}
