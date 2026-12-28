import { getTehranCompact, resolveMarketStatus } from '../../domain/marketTime.js';
import { normalizeIndexOverview, normalizeMarketWatch } from '../../domain/normalize.js';
import { selectSessionDisplay } from '../../domain/session.js';
import { MARKET_STATUS_JOB } from '../jobConfig.js';

export function createMarketService(deps) {
  const {
    store,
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

  let catalogForcePending = false;

  async function checkMarketStatusLight() {
    if (!state.ready || !state.repo || !isOnline() || state.marketLoading || state.jobs.market) return;
    if (state.jobs.statusCheck) return;
    if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible')
      return;
    if (Date.now() - (state.lastStatusCheckAt || 0) < MARKET_STATUS_JOB.throttleMs) return;
    store.setState({ lastStatusCheckAt: Date.now() });
    const job = (async () => {
      try {
        const payload = await api.getMarketOverview(1);
        const fetchedAt = new Date().toISOString();
        const indexOverview = normalizeIndexOverview(payload, fetchedAt);
        if (!indexOverview) return;
        store.setState({ marketIndex: indexOverview });
        await state.repo.setSnapshot('market_index', indexOverview);
        const next = resolveMarketStatus({ overview: indexOverview, now: new Date() });
        const todayCompact = Number(getTehranCompact(new Date()));
        const serverTradeDate = Number(indexOverview.tradeDate) || null;
        const liveOpen = computeLiveOpen(next, serverTradeDate, todayCompact);
        const wasLiveOpen = state.liveOpen;
        store.setState({
          marketStatus: liveOpen ? next : markStaleOpenStatus(next),
          liveOpen,
        });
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
      store.mutate((draft) => {
        draft.jobs.statusCheck = null;
      });
    });
    store.mutate((draft) => {
      draft.jobs.statusCheck = job;
    });
  }
  async function refreshMarket({ manual = false, reason: _reason = 'auto' } = {}) {
    if (!state.repo) return Promise.resolve();
    if (state.jobs.market) {
      if (manual) showToast('به‌روزرسانی بازار در حال انجام است…', 'info');
      return state.jobs.market;
    }
    store.setState({
      lastMarketAttemptAt: Date.now(),
      marketLoading: true,
      marketError: null,
    });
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
          store.setState({ marketIndex: indexOverview });
          await state.repo.setSnapshot('market_index', indexOverview);
        }
        store.setState({ offline: false, lastStatusCheckAt: Date.now() });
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
        store.setState({ marketStatus: status, liveOpen });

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
              store.setState({ liveSession, metadataStocks: stocks });
              await state.repo.setSnapshot('live_session_snapshot', liveSession);
              liveFetched = true;
              display = selectSessionDisplay({
                isOpen: true,
                serverTradeDate: sessionDate,
                liveSession,
                dailySession: state.dailySession,
              });
            } else {
              store.setState({
                marketError: 'دادهٔ زندهٔ بازار خالی بود؛ رکورد جلسهٔ آخر نمایش داده می‌شود.',
              });
            }
          } catch (error) {
            store.setState({
              marketError: `دریافت دادهٔ زندهٔ بازار ناموفق بود: ${toPersianErrorMessage(error)}`,
            });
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
                store.setState({ metadataStocks: metaStocks });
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
            store.setState({ dailyRetry: null });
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
          store.setState({ dailyRetry: null });
        }

        if (display) {
          applyDisplaySession(display);
          await resolveWatchlistIdentity();
          if (liveFetched) await syncQueueObservationsForWatchlist();
        } else if (state.stocks.length === 0) {
          store.setState({
            marketError:
              state.marketError ||
              'دادهٔ بازار هنوز در دسترس نیست. پس از بازگشایی بازار یا اتصال اینترنت دوباره تلاش کنید.',
          });
        }

        await loadDerivedData();
        recomputeAll();
      } catch (error) {
        store.setState({
          marketError: toPersianErrorMessage(error),
          marketStatus: state.marketStatus || fallbackLocalStatus(),
          liveOpen: false,
        });
        recomputeAll();
        showToast('دریافت دادهٔ بازار ناموفق بود؛ دادهٔ ذخیره‌شده نمایش داده می‌شود.', 'error');
      } finally {
        store.setState({ marketLoading: false });
        store.mutate((draft) => {
          draft.jobs.market = null;
        });
        if (!hasOpenOverlay()) renderHeader();
        requestViewRender();
        if (removedSincePrevious) catalogForcePending = true;
        if (isOnline()) kickDerivedJobs({ force: manual && liveFetched });
      }
    })();

    store.mutate((draft) => {
      draft.jobs.market = job;
    });
    return job;
  }

  function kickDerivedJobs({ force = false } = {}) {
    if (!state.ready || !isOnline()) return;
    void kickWatchlistJob({ force });
    void kickSectorJob({ force: false });
    void kickVolumeJob({ force: false });
    const catalogForce = Boolean(catalogForcePending);
    catalogForcePending = false;
    void kickCatalogJob({ force: catalogForce });
  }
  return { checkMarketStatusLight, refreshMarket, kickDerivedJobs };
}
