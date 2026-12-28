import { computeQueueHistoryDay, normalizeStaticThreshold } from '../domain/queueHistory.js';

const pending = new Map();
let requestSeq = 0;

function rpcFetch(url, timeoutMs) {
  requestSeq += 1;
  const requestId = `req_${requestSeq}`;
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    self.postMessage({ type: 'fetch', requestId, url, timeoutMs });
  });
}

self.onmessage = async (event) => {
  const message = event.data || {};

  if (message.type === 'fetchResult') {
    const entry = pending.get(message.requestId);
    if (!entry) return;
    pending.delete(message.requestId);
    if (message.ok) {
      entry.resolve(message.payload);
    } else {
      const error = /** @type {Error & {code?: string|null}} */ (
        new Error(message.error?.message || 'خطای دریافت داده')
      );
      error.code = message.error?.code ?? null;
      entry.reject(error);
    }
    return;
  }

  if (message.type !== 'backfill') return;
  const { jobId } = message;
  const items = Array.isArray(message.items) ? message.items : [];
  self.postMessage({ type: 'started', jobId, total: items.length });

  for (const item of items) {
    const date = item?.date;
    try {
      const thresholdPayload = await rpcFetch(item.thresholdUrl, 12000);
      const historyPayload = await rpcFetch(item.historyUrl, 45000);
      const threshold = normalizeStaticThreshold(thresholdPayload, date);
      if (!threshold) {
        self.postMessage({
          type: 'day',
          jobId,
          date,
          ok: false,
          error: 'سقف/کف مجاز این تاریخ در دسترس نیست.',
        });
        continue;
      }
      const result = computeQueueHistoryDay(historyPayload, threshold.maxAllowed, threshold.minAllowed);
      self.postMessage({
        type: 'day',
        jobId,
        date,
        ok: true,
        buyPeak: result.buyPeak,
        sellPeak: result.sellPeak,
        buyEpisodes: result.buyEpisodes,
        sellEpisodes: result.sellEpisodes,
        snapshots: result.snapshots,
        empty: result.empty,
      });
    } catch (error) {
      self.postMessage({
        type: 'day',
        jobId,
        date,
        ok: false,
        error: error?.name === 'AbortError' ? 'زمان درخواست تمام شد.' : String(error?.message || error),
      });
    }
  }
  self.postMessage({ type: 'done', jobId });
};
