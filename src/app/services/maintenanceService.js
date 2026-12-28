import { normalizeSymbol } from '../../domain/normalize.js';
import { getTehranCompact } from '../../domain/marketTime.js';
import { createJobRunner } from '../jobRunner.js';

export const CACHE_RETENTION_DAYS = 30;
export const QUEUE_RETENTION_DATES = 240;

/**
 * نگهداری دوره‌ای داده‌ها: هرس کش‌های قدیمی و ردیف‌های صف.
 * روزی یک‌بار بر اساس تاریخ تهران (با force قابل عبور).
 * @param {{state: any, now?: () => Date, clock?: () => number}} options
 */
export function createMaintenanceService({ state, now = () => new Date(), clock = () => Date.now() }) {
  const runner = createJobRunner({ name: 'cache-retention', clock });

  async function runCacheRetention({ force = false } = {}) {
    return runner.run(
      async () => {
        if (!state.repo?.pruneCaches) return { skipped: true, reason: 'no-repo' };
        const current = now();
        const today = Number(getTehranCompact(current));
        const snapshot = await state.repo.getSnapshot('cache_retention_meta');
        if (!force && Number(snapshot?.data?.lastRunDate) === today) {
          return { skipped: true, date: today };
        }
        const keepCodes = [];
        for (const row of state.watchlist || []) {
          if (row.ins_code) keepCodes.push(String(row.ins_code));
          const stock = state.stocksBySymbol?.get(normalizeSymbol(row.symbol));
          if (stock?.insCode) keepCodes.push(String(stock.insCode));
        }
        const result = await state.repo.pruneCaches({
          keepCodes,
          nowIso: current.toISOString(),
          staleDays: CACHE_RETENTION_DAYS,
          queueKeepDates: QUEUE_RETENTION_DATES,
        });
        await state.repo.setSnapshot('cache_retention_meta', {
          lastRunDate: today,
          prunedAt: current.toISOString(),
          result,
        });
        return { skipped: false, date: today, result };
      },
      { force },
    );
  }

  return { runCacheRetention, runner };
}
