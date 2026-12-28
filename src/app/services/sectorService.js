import { buildSectorPeFallback } from '../../domain/metrics.js';
import { normalizeInstrumentInfo } from '../../domain/normalize.js';

export function createSectorService(deps) {
  const {
    state,
    api,
    runPool,
    isOnline,
    isFreshToday,
    recomputeAll,
    requestViewRender,
    updateJobStatus,
    toPersianErrorMessage,
  } = deps;

  async function persistSector(sectorCode, sectorName, sectorPe, source, updatedAt) {
    const entry = {
      sector_code: String(sectorCode),
      sector_name: sectorName || '',
      sector_pe: Number.isFinite(sectorPe) && sectorPe > 0 ? sectorPe : null,
      source,
      updated_at: updatedAt,
    };
    state.sectorCache.set(entry.sector_code, entry);
    await state.repo.setSectorCache({
      sectorCode: entry.sector_code,
      sectorName: entry.sector_name,
      sectorPe: entry.sector_pe,
      source,
      updatedAt,
    });
  }

  function collectSectorGroups() {
    const groups = new Map();
    for (const stock of state.stocks) {
      const code = String(stock.sectorCode || '');
      if (!code) continue;
      if (!groups.has(code)) groups.set(code, []);
      groups.get(code).push(stock);
    }
    return groups;
  }

  function kickSectorJob({ force = false } = {}) {
    if (state.jobs.sectors) return state.jobs.sectors;
    if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
    if (force) state.sectorAttempted.clear();

    const groups = collectSectorGroups();
    const fallbackMap = buildSectorPeFallback(state.stocks);
    const needed = [];

    for (const [sectorCode, list] of groups) {
      let entry = state.sectorCache.get(sectorCode);
      if (!force && (!entry || !isFreshToday(entry.updated_at) || entry.source !== 'direct')) {
        const cachedInfo = list
          .map((stock) => state.instrumentInfo.get(stock.insCode))
          .find((info) => info && info.sectorPE > 0 && isFreshToday(info.updatedAt));
        if (cachedInfo) {
          entry = {
            sector_code: sectorCode,
            sector_name: cachedInfo.sectorName || entry?.sector_name || '',
            sector_pe: cachedInfo.sectorPE,
            source: 'direct',
            updated_at: cachedInfo.updatedAt,
          };
          needed.push({ sectorCode, stock: list[0], cachedInfo });
          continue;
        }
      }
      const needsDirect = force || !entry || !isFreshToday(entry.updated_at) || entry.source !== 'direct';
      if (!needsDirect) continue;
      if (!force && state.sectorAttempted.has(sectorCode)) continue;
      needed.push({ sectorCode, stock: list[0] });
    }

    const cachedPersists = needed
      .filter((item) => item.cachedInfo)
      .map((item) =>
        persistSector(
          item.sectorCode,
          item.cachedInfo.sectorName,
          item.cachedInfo.sectorPE,
          'direct',
          item.cachedInfo.updatedAt,
        ).catch(() => {}),
      );
    const networkNeeded = needed.filter((item) => !item.cachedInfo);
    if (!networkNeeded.length) {
      if (cachedPersists.length > 0) {
        Promise.all(cachedPersists).then(() => {
          recomputeAll();
          requestViewRender();
        });
      }
      return Promise.resolve();
    }

    state.sectorRefresh = {
      running: true,
      done: 0,
      total: networkNeeded.length,
      error: null,
    };
    state.derivedErrors.sectors = null;
    updateJobStatus();

    const job = (async () => {
      let lastError = null;
      await runPool(networkNeeded, 2, async ({ sectorCode, stock }) => {
        state.sectorAttempted.add(sectorCode);
        try {
          const payload = await api.getInstrumentInfo(stock.insCode);
          const info = normalizeInstrumentInfo(payload);
          if (!info) throw new Error('پاسخ اطلاعات سهم نامعتبر بود.');
          const nowIso = new Date().toISOString();
          info.updatedAt = nowIso;
          state.instrumentInfo.set(stock.insCode, info);
          await state.repo.setInstrumentInfoCache(stock.insCode, info);
          const existing = state.sectorCache.get(sectorCode);
          const name = info.sectorName || existing?.sector_name || '';
          if (info.sectorPE > 0) {
            await persistSector(sectorCode, name, info.sectorPE, 'direct', nowIso);
          } else {
            const fallback = fallbackMap.get(sectorCode)?.pe ?? null;
            await persistSector(sectorCode, name, fallback, fallback > 0 ? 'median' : 'none', nowIso);
          }
        } catch (error) {
          lastError = toPersianErrorMessage(error);
        } finally {
          state.sectorRefresh.done += 1;
          updateJobStatus();
        }
      });

      state.sectorRefresh = {
        running: false,
        done: state.sectorRefresh.done,
        total: networkNeeded.length,
        error: lastError,
      };
      if (lastError) {
        state.derivedErrors.sectors =
          'برخی P/Eهای صنعت دریافت نشدند؛ برای صنایع بدون داده، میانهٔ P/E سهم‌ها به‌صورت «تخمینی» نمایش داده می‌شود.';
      }
      recomputeAll();
      updateJobStatus();
      requestViewRender();
    })()
      .catch((error) => {
        const message = toPersianErrorMessage(error);
        state.derivedErrors.sectors = message;
        state.sectorRefresh = { ...state.sectorRefresh, running: false, error: message };
        updateJobStatus();
      })
      .finally(() => {
        state.jobs.sectors = null;
      });

    state.jobs.sectors = job;
    return job;
  }
  return { persistSector, collectSectorGroups, kickSectorJob };
}
