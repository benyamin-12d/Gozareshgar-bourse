import { buildSectorPeFallback, detectQueue, enrichStock } from '../domain/metrics.js';
import { evaluateWatchlistReport } from '../conditions/engine.js';
import { catalogVolumeStat } from '../domain/catalog.js';

export function createRecompute({ store, state, core }) {
  const { getSessionDate, getQueueWindow, queueStatsKey, resolveStock, getSessionCloses } = core;

  function resolveVolumeStat(stock) {
    const stored = state.volumeMap.get(String(stock.insCode)) || null;
    if (stored && stored.avgVolume > 0) return stored;
    return catalogVolumeStat(stock, state.settings.volume_avg_days) || null;
  }

  function resolveSessionCloses(stock) {
    const stored = getSessionCloses(stock.insCode);
    if (stored && stored.length) return stored;
    return Array.isArray(stock.catalogCloses) && stock.catalogCloses.length ? stock.catalogCloses : null;
  }

  function recomputeReport() {
    const fallbackMap = buildSectorPeFallback(state.stocks);
    const sessionDate = getSessionDate();
    const queueWindow = getQueueWindow(sessionDate);
    const items = state.watchlist.map((watchlistRow) => {
      const stock = resolveStock(watchlistRow);
      if (!stock) return { watchlistRow, stock: null };
      const info = state.instrumentInfo.get(stock.insCode) || null;
      const sectorCode = String(info?.sectorCode || stock.sectorCode || '');
      const sectorEntry = state.sectorCache.get(sectorCode) || null;
      const sectorFallback = fallbackMap.get(sectorCode) || null;
      const volumeStat = resolveVolumeStat(stock);
      const priceHistory = state.priceCache.get(stock.insCode)?.rows || null;
      const flowRecords = state.flowCache.get(stock.insCode)?.records || null;
      const queue = detectQueue(stock, info);
      const queueStats = queue.active
        ? state.queueStats.get(
            queueStatsKey(stock.insCode, queue.side, sessionDate, queueWindow.startDate),
          ) || null
        : null;
      const enriched = enrichStock(stock, {
        info,
        sectorEntry,
        sectorFallback,
        volumeStat,
        priceHistory,
        sessionCloses: resolveSessionCloses(stock),
        flowRecords,
        settings: state.settings,
        queueStats,
        queueCoverage: queue.active ? state.queueCoverage.get(String(stock.insCode)) || null : null,
      });
      return { watchlistRow, stock: enriched };
    });
    store.setState({
      report: evaluateWatchlistReport({ items, settings: state.settings, toggles: state.toggles }),
    });
  }

  function recomputeRadar() {
    const fallbackMap = buildSectorPeFallback(state.stocks);
    const radarBase = state.stocks.map((stock) => {
      const info = state.instrumentInfo.get(stock.insCode) || null;
      const sectorCode = String(info?.sectorCode || stock.sectorCode || '');
      return enrichStock(stock, {
        info,
        sectorEntry: state.sectorCache.get(sectorCode) || null,
        sectorFallback: fallbackMap.get(sectorCode) || null,
        volumeStat: resolveVolumeStat(stock),
        sessionCloses: resolveSessionCloses(stock),
        settings: state.settings,
      });
    });
    store.setState({ radarBase, radarDirty: false });
  }

  function recomputeAll() {
    recomputeReport();
    store.setState({ radarDirty: true });
    // رادار فقط وقتی فعال/دیده می‌شود محاسبه می‌شود؛ در بارگذاری اول یا وقتی لیست پایه خالی است یک‌بار ساخته می‌شود.
    if (state.view === 'radar' || !Array.isArray(state.radarBase) || state.radarBase.length === 0) {
      recomputeRadar();
    }
  }
  return { resolveVolumeStat, resolveSessionCloses, recomputeReport, recomputeRadar, recomputeAll };
}
