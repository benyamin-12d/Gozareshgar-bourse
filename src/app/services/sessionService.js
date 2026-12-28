import { canRequestDailyHistory, getTehranCompact, isSameTehranDay } from '../../domain/marketTime.js';
import {
  assessDailyCompleteness,
  buildDailySessionStocks,
  resolveSessionTargetDate as resolveTargetSessionDate,
  selectSessionDisplay,
} from '../../domain/session.js';
import {
  extractTradingDates,
  normalizeClosingInfoStock,
  normalizeDailySessionRows,
  normalizeSymbol,
} from '../../domain/normalize.js';
import { createJobRunner } from '../jobRunner.js';
import { SESSION_JOB } from '../jobConfig.js';

export function createSessionService(deps) {
  const {
    store,
    state,
    api,
    runPool,
    isOnline,
    resolveStock,
    resolveWatchlistInsCode,
    setStocks,
    fallbackLocalStatus,
    mergeStocksIntoCatalog,
    stocksWithHaltedCatalog,
    resolveWatchlistIdentity,
    loadDerivedData,
    recomputeAll,
    requestViewRender,
  } = deps;

  const tradingDatesRunner = createJobRunner({ name: 'trading-dates' });

  function applyDisplaySession(display) {
    if (!display || !Array.isArray(display.stocks) || display.stocks.length === 0) return false;
    store.setState({ activeDisplay: display });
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
        const base = indexByCode.has(code)
          ? list[indexByCode.get(code)]
          : state.stocksByIns.get(code) || null;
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
    const effectiveClosing = Boolean(closingApplied && !closingApplied.sameDate);
    store.setState({
      totalInstruments: display.totalInstruments ?? activeStocks.length,
      snapshotFetchedAt:
        closingApplied?.fetchedAt ||
        (display.source === 'daily'
          ? display.fetchedAt || display.capturedAt || null
          : display.capturedAt || display.fetchedAt || null),
      snapshotFromCache: !display.isLive,
      sessionInfo: {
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
      },
    });
    return true;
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

    /** @type {Record<string, any>} */
    const statePatch = {
      settings,
      toggles,
      watchlist,
      sectorCache,
      instrumentInfo,
      flowCache,
      priceCache,
      volumeMeta: volumeMetaSnapshot.data || null,
      marketIndex: indexSnapshot.data || null,
      marketStatus: fallbackLocalStatus(),
    };
    if (Array.isArray(datesSnapshot.data?.dates)) {
      statePatch.tradingDates = datesSnapshot.data.dates;
      statePatch.tradingDatesUpdatedAt = datesSnapshot.updatedAt;
    }
    store.setState(statePatch);

    if (Array.isArray(catalogSnapshot.data?.items)) {
      store.mutate((draft) => {
        for (const entry of catalogSnapshot.data.items) {
          if (entry?.insCode) draft.instrumentCatalog.set(String(entry.insCode), entry);
        }
        draft.catalogMeta = {
          scannedAt: catalogSnapshot.data.scannedAt || null,
          updatedAt: catalogSnapshot.data.updatedAt || catalogSnapshot.updatedAt || null,
          version: Number(catalogSnapshot.data.version) || null,
        };
      });
    }

    if (liveSnapshot.data && Array.isArray(liveSnapshot.data.stocks) && liveSnapshot.data.stocks.length > 0) {
      store.setState({ liveSession: liveSnapshot.data });
    }
    if (
      dailySnapshot.data &&
      Array.isArray(dailySnapshot.data.stocks) &&
      dailySnapshot.data.stocks.length > 0
    ) {
      store.setState({ dailySession: dailySnapshot.data });
    }
    if (
      closingSnapshot.data &&
      Array.isArray(closingSnapshot.data.stocks) &&
      closingSnapshot.data.stocks.length > 0
    ) {
      store.setState({ closingSession: closingSnapshot.data });
    }
    if (!state.liveSession && legacySnapshot.data && Array.isArray(legacySnapshot.data.stocks)) {
      const inferredDate =
        Number(indexSnapshot.data?.tradeDate) || Number(datesSnapshot.data?.dates?.[0]) || null;
      store.setState({
        liveSession: {
          tradeDate: inferredDate,
          capturedAt: legacySnapshot.data.fetchedAt || legacySnapshot.updatedAt,
          fetchedAt: legacySnapshot.data.fetchedAt || legacySnapshot.updatedAt,
          stocks: legacySnapshot.data.stocks,
          totalInstruments: legacySnapshot.data.totalInstruments ?? legacySnapshot.data.stocks.length,
          legacy: true,
        },
      });
    }
    const initialDisplay = selectSessionDisplay({
      isOpen: false,
      serverTradeDate: null,
      liveSession: state.liveSession,
      dailySession: state.dailySession,
    });
    if (initialDisplay) applyDisplaySession(initialDisplay);

    store.setState({
      volumeMap: await repo.getVolumeMap(state.settings.volume_avg_days),
      closeMap: await repo.getDailyCloseMap(),
    });
    await resolveWatchlistIdentity();
    await loadDerivedData();
    recomputeAll();
  }
  function resolveSessionTargetDate(options = {}) {
    return resolveTargetSessionDate({
      ...options,
      dailySession: state.dailySession,
      liveSession: state.liveSession,
    });
  }
  function dailyAttemptAllowed(date, force) {
    if (force) return true;
    if (
      state.lastDailyAttemptDate === date &&
      Date.now() - state.lastDailyAttemptAt < SESSION_JOB.dailyAttemptThrottleMs
    ) {
      return false;
    }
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
      store.setState({ dailySession: null });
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
      store.setState({ lastDailyAttemptDate: date, lastDailyAttemptAt: Date.now() });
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
          haltedCodes: [...haltedCodes],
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
          store.setState({ dailySession });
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
    return (
      isCompleteDailySession(state.dailySession) && Number(state.dailySession.tradeDate) === Number(date)
    );
  }

  function scheduleDailyRetry(date, attempts = 0) {
    const target = Number(date);
    if (!(target > 0) || attempts >= SESSION_JOB.dailyRetryDelaysMs.length) {
      store.setState({ dailyRetry: null });
      return;
    }
    const previous = state.dailyRetry && Number(state.dailyRetry.date) === target ? state.dailyRetry : null;
    store.setState({
      dailyRetry: {
        date: target,
        attempts,
        nextAt: Date.now() + SESSION_JOB.dailyRetryDelaysMs[Math.max(0, attempts)],
        startedAt: previous?.startedAt || Date.now(),
      },
    });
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
    const closingSession = {
      tradeDate: date,
      fetchedAt: new Date().toISOString(),
      stocks,
      totalInstruments: stocks.length,
    };
    store.setState({ closingSession });
    try {
      await state.repo.setSnapshot('closing_session_snapshot', closingSession);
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
      store.setState({ dailyRetry: null });
      return;
    }
    // این زمان‌بندی یک backoff عمومی jobRunner نیست (توالی تأخیرها و منطق تلاش/موفقیت خاص است)
    // و به‌صورت زنجیرهٔ صریح Promise با سازگاری state.jobs.dailyRetry نگه داشته شده است.
    const job = (async () => {
      const target = Number(retry.date);
      await ensureDailySession(target, {
        force: true,
        onlyTarget: true,
        baseStocks: state.stocks,
      });
      if (hasOfficialDailySession(target)) {
        store.setState({ dailyRetry: null });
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
        store.mutate((draft) => {
          draft.jobs.dailyRetry = null;
        });
      });
    store.mutate((draft) => {
      draft.jobs.dailyRetry = job;
    });
  }
  async function ensureTradingDates({ force = false } = {}) {
    const todayCompact = getTehranCompact(state.now);
    const isOpen = Boolean(state.liveOpen || state.marketStatus?.isOpen);
    const sameDay = state.tradingDatesUpdatedAt && isSameTehranDay(state.tradingDatesUpdatedAt, state.now);
    if (!force && state.tradingDates.length > 0 && sameDay) {
      if (!isOpen || state.tradingDates[0] === todayCompact) return state.tradingDates;
      if (Date.now() - state.tradingDatesAttemptedAt < SESSION_JOB.tradingDatesAttemptThrottleMs) {
        return state.tradingDates;
      }
    }
    if (state.jobs.tradingDates) return state.jobs.tradingDates;
    if (tradingDatesRunner.running) return state.jobs.tradingDates || Promise.resolve();

    // Throttle gate returns cached dates synchronously without starting a job; single-flight and
    // the actual fetch attempt are delegated to jobRunner with SESSION_JOB timing constants.
    store.setState({ tradingDatesAttemptedAt: Date.now() });
    const task = async () => {
      try {
        const payload = await api.getIndexHistory();
        const dates = extractTradingDates(payload, 120);
        if (!dates.length) throw new Error('تاریخ‌های معاملاتی از سرور بورس دریافت نشد.');
        const savedAt = await state.repo.setSnapshot('trading_dates', { dates });
        store.setState({ tradingDates: dates, tradingDatesUpdatedAt: savedAt });
        return dates;
      } catch (error) {
        if (state.tradingDates.length > 0) {
          console.warn('Trading dates refresh failed; using cache.', error);
          return state.tradingDates;
        }
        throw error;
      }
    };
    const job = tradingDatesRunner.run(task, { force }).then((result) => {
      if (!result.ok) throw result.error;
      return result.value;
    });
    store.mutate((draft) => {
      draft.jobs.tradingDates = job;
    });
    job
      .finally(() => {
        store.mutate((draft) => {
          draft.jobs.tradingDates = null;
        });
      })
      .catch(() => {});
    return job;
  }
  return {
    applyDisplaySession,
    loadLocalState,
    resolveSessionTargetDate,
    ensureDailySession,
    ensureTradingDates,
    fetchMissingClosingStocks,
    hasOfficialDailySession,
    isCompleteDailySession,
    statesHaveStocks,
    maybeRetryOfficialDaily,
    scheduleDailyRetry,
  };
}
