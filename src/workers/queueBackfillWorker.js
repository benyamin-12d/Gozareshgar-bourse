import { queueBackfillUrls } from '../api.js';
import { computeQueueHistoryDay, normalizeStaticThreshold } from '../domain/queueHistory.js';

async function fetchJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`پاسخ نامعتبر سرور (کد ${response.status})`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type !== 'backfill') return;
  const { jobId, insCode, dates } = message;
  const list = Array.isArray(dates) ? dates : [];
  self.postMessage({ type: 'started', jobId, total: list.length });
  for (let index = 0; index < list.length; index += 1) {
    const date = list[index];
    try {
      const urls = queueBackfillUrls(insCode, date);
      const [thresholdPayload, historyPayload] = await Promise.all([
        fetchJson(urls.threshold, 12000),
        fetchJson(urls.history, 45000),
      ]);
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
