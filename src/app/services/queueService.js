import { queueBackfillUrls as defaultQueueBackfillUrls } from '../../api.js';
import { formatNumber } from '../../utils/format.js';
import { detectQueue } from '../../domain/metrics.js';
import { createBackfillRpcHost } from '../../workers/backfillRpcHost.js';

function defaultCreateWorker() {
  return new Worker(new URL('../../workers/queueBackfillWorker.js', import.meta.url), {
    type: 'module',
  });
}

export function createQueueService(deps) {
  const {
    store,
    state,
    api,
    isOnline,
    storageErrorMessage,
    getSessionDate,
    getQueueWindow,
    resolveStock,
    loadDerivedData,
    recomputeAll,
    requestViewRender,
    showToast,
    toPersianErrorMessage,
    renderQueueHistoryControl,
    createWorker = defaultCreateWorker,
    canUseWorker = () => typeof Worker !== 'undefined',
    queueBackfillUrls = defaultQueueBackfillUrls,
  } = deps;

  async function syncQueueObservations(rows) {
    const sessionDate = Number(getSessionDate());
    if (!(sessionDate > 0)) return;
    for (const { stock } of rows) {
      const info = state.instrumentInfo.get(stock.insCode) || null;
      const queue = detectQueue(stock, info);
      if (!queue.active || !(queue.volume > 0)) continue;
      await state.repo.saveQueueLivePeak({
        insCode: stock.insCode,
        tradeDate: sessionDate,
        side: queue.side,
        volume: queue.volume,
      });
    }
  }

  async function syncQueueObservationsForWatchlist() {
    if (!state.watchlist.length || !state.stocks.length) return;
    const rows = state.watchlist
      .map((row) => ({ row, stock: resolveStock(row) }))
      .filter((item) => item.stock);
    if (rows.length) await syncQueueObservations(rows);
  }

  function updateQueueBackfillUi() {
    if (typeof document === 'undefined') return;
    const elements = /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll('[data-queue-history]')
    );
    for (const element of elements) {
      const code = element.dataset.queueHistory;
      const stock = (state.stocks || []).find((item) => String(item.insCode) === String(code));
      if (stock) element.innerHTML = renderQueueHistoryControl(stock, state);
    }
  }

  async function handleQueueBackfillMessage(message) {
    const job = state.queueBackfill;
    if (!job || message.jobId !== job.jobId) return;
    if (message.type === 'started') {
      const total = Number(message.total);
      if (Number.isFinite(total) && total > 0) {
        store.mutate((draft) => {
          if (draft.queueBackfill) draft.queueBackfill.total = total;
        });
      }
      updateQueueBackfillUi();
      return;
    }
    if (message.type === 'day') {
      if (message.ok) {
        let errorText = null;
        try {
          await state.repo.saveQueueHistoricalDay({
            insCode: job.insCode,
            tradeDate: Number(message.date),
            buyPeak: Number(message.buyPeak) || 0,
            sellPeak: Number(message.sellPeak) || 0,
            buyEpisodes: Number(message.buyEpisodes) || 0,
            sellEpisodes: Number(message.sellEpisodes) || 0,
            fetchedAt: new Date().toISOString(),
          });
        } catch (error) {
          errorText = `${message.date}: ${storageErrorMessage(error)}`;
        }
        store.mutate((draft) => {
          const current = draft.queueBackfill;
          if (!current) return;
          if (errorText) {
            current.failed += 1;
            if (current.errors.length < 5) current.errors.push(errorText);
          }
          current.done += 1;
        });
      } else {
        store.mutate((draft) => {
          const current = draft.queueBackfill;
          if (!current) return;
          current.failed += 1;
          if (current.errors.length < 5) {
            current.errors.push(`${message.date}: ${message.error || 'خطای دریافت'}`);
          }
          current.done += 1;
        });
      }
      updateQueueBackfillUi();
      return;
    }
    if (message.type === 'done') {
      await finishQueueBackfill({ cancelled: false });
    }
  }

  async function finishQueueBackfill({ cancelled = false, error = null } = {}) {
    const job = state.queueBackfill;
    if (!job) return;
    const worker = state.queueBackfillWorker;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
    }
    store.setState({ queueBackfillWorker: null, queueBackfill: null });
    try {
      await loadDerivedData();
    } catch {
      // ignore refresh errors; report stays usable.
    }
    recomputeAll();
    updateQueueBackfillUi();
    requestViewRender();
    const saved = Math.max(0, job.done - job.failed);
    if (error) {
      showToast(`ساخت تاریخچهٔ صف ناموفق بود: ${error}`, 'error');
    } else if (cancelled) {
      showToast(`ساخت تاریخچه لغو شد؛ ${formatNumber(saved)} روز ذخیره‌شده ماند.`, 'info');
    } else if (job.failed > 0) {
      showToast(
        `${formatNumber(saved)} روز ذخیره شد؛ ${formatNumber(job.failed)} روز ناموفق بود. دوباره می‌توانی تلاش کنی.`,
        'warning',
      );
    } else {
      showToast(`تاریخچهٔ صف ${job.symbol} کامل شد (${formatNumber(job.done)} روز).`, 'success');
    }
  }

  async function startQueueBackfill(insCode) {
    if (state.queueBackfill?.running) {
      showToast('یک ساخت تاریخچهٔ صف در حال انجام است؛ اول آن را کامل یا لغو کن.', 'info');
      return;
    }
    if (!isOnline()) {
      showToast('برای ساخت تاریخچهٔ صف به اینترنت نیاز است.', 'error');
      return;
    }
    if (!canUseWorker()) {
      showToast('مرورگر از Web Worker پشتیبانی نمی‌کند.', 'error');
      return;
    }
    if (!state.repo) return;
    const stock = (state.stocks || []).find((item) => String(item.insCode) === String(insCode));
    if (!stock?.insCode) {
      showToast('این سهم در اسنپ‌شات فعلی پیدا نشد.', 'error');
      return;
    }
    const sessionDate = getSessionDate();
    const window = getQueueWindow(sessionDate);
    if (!(window.total > 0) || window.startDate === null) {
      showToast('تاریخ‌های معاملاتی برای پنجرهٔ صف در دسترس نیست.', 'warning');
      return;
    }
    let cachedDates;
    try {
      cachedDates = await state.repo.getQueueCachedDates(stock.insCode, window.startDate, sessionDate);
    } catch (error) {
      showToast(storageErrorMessage(error), 'error');
      return;
    }
    const missing = window.dates.filter((date) => !cachedDates.has(Number(date)));
    if (!missing.length) {
      showToast(`تاریخچهٔ صف ${stock.symbol} برای پنجرهٔ ${formatNumber(window.days)} روزه کامل است.`, 'info');
      return;
    }
    const jobId = `qb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    store.setState({
      queueBackfill: {
        jobId,
        insCode: String(stock.insCode),
        symbol: stock.symbol,
        total: missing.length,
        done: 0,
        failed: 0,
        running: true,
        errors: [],
        startedAt: Date.now(),
      },
      queueBackfillChain: Promise.resolve(),
    });
    updateQueueBackfillUi();
    try {
      const worker = createWorker();
      store.setState({ queueBackfillWorker: worker });
      const rpcHost = createBackfillRpcHost({
        requestUrl: (url, options) => api.requestUrl(url, options),
        isActive: () =>
          Boolean(
            state.queueBackfill &&
            state.queueBackfill.jobId === jobId &&
            state.queueBackfillWorker === worker,
          ),
      });
      worker.onmessage = (event) => {
        const message = event.data || {};
        if (message.type === 'fetch') {
          rpcHost.handleMessage(worker, message).catch((error) => {
            console.warn('Queue backfill RPC failed', error);
          });
          return;
        }
        if (!state.queueBackfill || state.queueBackfill.jobId !== message.jobId) return;
        const next = state.queueBackfillChain
          .then(() => handleQueueBackfillMessage(message))
          .catch((error) => {
            console.warn('Queue backfill message failed', error);
          });
        store.setState({ queueBackfillChain: next });
      };
      worker.onerror = (event) => {
        if (!state.queueBackfill) return;
        const message = event?.message || 'خطای Web Worker';
        const next = state.queueBackfillChain
          .then(() => finishQueueBackfill({ cancelled: false, error: message }))
          .catch(() => {});
        store.setState({ queueBackfillChain: next });
      };
      worker.postMessage({
        type: 'backfill',
        jobId,
        items: missing.map((date) => {
          const urls = queueBackfillUrls(stock.insCode, date);
          return { date, thresholdUrl: urls.threshold, historyUrl: urls.history };
        }),
      });
    } catch (error) {
      store.setState({ queueBackfill: null, queueBackfillWorker: null });
      updateQueueBackfillUi();
      showToast(`اجرای Worker ممکن نشد: ${toPersianErrorMessage(error)}`, 'error');
    }
  }

  function cancelQueueBackfill() {
    if (!state.queueBackfill?.running) return;
    const worker = state.queueBackfillWorker;
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
    }
    store.setState({ queueBackfillWorker: null });
    const next = state.queueBackfillChain
      .then(() => finishQueueBackfill({ cancelled: true }))
      .catch(() => {});
    store.setState({ queueBackfillChain: next });
  }
  return {
    syncQueueObservations,
    syncQueueObservationsForWatchlist,
    updateQueueBackfillUi,
    handleQueueBackfillMessage,
    finishQueueBackfill,
    startQueueBackfill,
    cancelQueueBackfill,
  };
}
