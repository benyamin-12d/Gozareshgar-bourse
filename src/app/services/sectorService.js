import { buildSectorPeFallback } from '../../domain/metrics.js';
import { normalizeInstrumentInfo } from '../../domain/normalize.js';
import { createJobRunner } from '../jobRunner.js';
import { SECTOR_JOB } from '../jobConfig.js';

export function createSectorService(deps) {
  const {
    store,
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

  const runner = createJobRunner({
    name: 'sector',
    failureCooldownMs: SECTOR_JOB.failureCooldownMs,
    initialProgress: { running: false, done: 0, total: 0, error: null },
    onChange: (progress) => {
      store.setState({
        sectorRefresh: {
          running: progress.running,
          done: progress.done,
          total: progress.total,
          error: progress.error,
        },
      });
      updateJobStatus();
    },
    onActivityChange: (active) => {
      if (!active) store.setState({ jobs: { ...state.jobs, sectors: null } });
    },
  });

  async function persistSector(sectorCode, sectorName, sectorPe, source, updatedAt) {
    const entry = {
      sector_code: String(sectorCode),
      sector_name: sectorName || '',
      sector_pe: Number.isFinite(sectorPe) && sectorPe > 0 ? sectorPe : null,
      source,
      updated_at: updatedAt,
    };
    store.mutate((draft) => {
      draft.sectorCache.set(entry.sector_code, entry);
    });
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
    if (runner.running) return state.jobs.sectors || Promise.resolve();
    if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
    if (force && SECTOR_JOB.forceClearsAttempted) {
      store.mutate((draft) => {
        draft.sectorAttempted.clear();
      });
    }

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

    const task = async (ctx) => {
      ctx.setProgress({ running: true, done: 0, total: networkNeeded.length, error: null });
      store.mutate((draft) => {
        draft.derivedErrors.sectors = null;
      });
      updateJobStatus();
      let lastError = null;
      let done = 0;
      try {
        await runPool(networkNeeded, 2, async ({ sectorCode, stock }) => {
          store.mutate((draft) => {
            draft.sectorAttempted.add(sectorCode);
          });
          try {
            const payload = await api.getInstrumentInfo(stock.insCode);
            const info = normalizeInstrumentInfo(payload);
            if (!info) throw new Error('پاسخ اطلاعات سهم نامعتبر بود.');
            const nowIso = new Date().toISOString();
            info.updatedAt = nowIso;
            store.mutate((draft) => {
              draft.instrumentInfo.set(stock.insCode, info);
            });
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
            done += 1;
            ctx.setProgress({ done });
            updateJobStatus();
          }
        });
        if (lastError) {
          store.mutate((draft) => {
            draft.derivedErrors.sectors =
              'برخی P/Eهای صنعت دریافت نشدند؛ برای صنایع بدون داده، میانهٔ P/E سهم‌ها به‌صورت «تخمینی» نمایش داده می‌شود.';
          });
          recomputeAll();
          updateJobStatus();
          requestViewRender();
          const error = new Error(lastError);
          /** @type {any} */ (error).preserveSectorError = true;
          throw error;
        }
        recomputeAll();
        updateJobStatus();
        requestViewRender();
      } catch (error) {
        if (!(/** @type {any} */ (error)?.preserveSectorError)) {
          const message = toPersianErrorMessage(error);
          store.mutate((draft) => {
            draft.derivedErrors.sectors = message;
          });
          updateJobStatus();
        }
        throw error;
      }
    };

    const job = runner.run(task);
    if (runner.running) {
      store.setState({ jobs: { ...state.jobs, sectors: job } });
    }
    return job;
  }
  return { persistSector, collectSectorGroups, kickSectorJob };
}
