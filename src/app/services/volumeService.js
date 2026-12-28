import { extractDailyVolumes } from '../../domain/normalize.js';
import { rankVolumeHistoryDates } from '../../domain/volumeHistory.js';
import { formatNumber } from '../../utils/format.js';

export function createVolumeService(deps) {
  const {
    state,
    api,
    runPool,
    isOnline,
    ensureTradingDates,
    recomputeAll,
    requestViewRender,
    updateJobStatus,
    showToast,
    toPersianErrorMessage,
  } = deps;

  const VOLUME_HISTORY_KEEP_DAYS = 120;
  const VOLUME_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
  const VOLUME_FAILURE_COOLDOWN_MS = 10 * 60 * 1000;

  function kickVolumeJob({ force = false, minDays = 0 } = {}) {
    if (state.jobs.volumes) {
      const requested = Math.max(0, Math.floor(Number(minDays) || 0));
      if (requested > (Number(state.volumeMeta?.builtDays) || 0)) {
        state.pendingVolumeMinDays = Math.max(state.pendingVolumeMinDays || 0, requested);
      }
      return state.jobs.volumes;
    }
    if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
    if (!force && state.volumeFailedAt && Date.now() - state.volumeFailedAt < VOLUME_FAILURE_COOLDOWN_MS) {
      return Promise.resolve();
    }

    const job = runVolumeJob(force, minDays)
      .catch((error) => {
        state.volumeFailedAt = Date.now();
        const message = toPersianErrorMessage(error);
        state.volumeBuild = { ...state.volumeBuild, running: false, error: message };
        state.derivedErrors.volumes = message;
        updateJobStatus();
        showToast('ساخت میانگین حجم ناموفق بود؛ در به‌روزرسانی بعدی دوباره تلاش می‌شود.', 'warning');
      })
      .finally(() => {
        state.jobs.volumes = null;
        const pending = state.pendingVolumeMinDays || 0;
        state.pendingVolumeMinDays = 0;
        if (pending > 0 && pending > (Number(state.volumeMeta?.builtDays) || 0) && isOnline()) {
          void kickVolumeJob({ force: false, minDays: pending });
        }
      });
    state.jobs.volumes = job;
    return job;
  }

  async function runVolumeJob(force, minDays = 0) {
    await ensureTradingDates({ force: false });
    if (!state.tradingDates.length) {
      throw new Error('تاریخ‌های معاملاتی در دسترس نیستند؛ میانگین حجم ساخته نشد.');
    }
    const volumeDays = Math.max(1, Math.floor(Number(state.settings.volume_avg_days) || 20));
    const requestedDays = Math.max(0, Math.floor(Number(minDays) || 0));
    const targetDays = Math.max(volumeDays, requestedDays);
    const refDate = Number(state.tradingDates[0]);
    const meta = state.volumeMeta;

    const storedBefore = await state.repo.getDailyVolumeDates();
    const plan = rankVolumeHistoryDates({
      tradingDates: state.tradingDates,
      refDate,
      targetDays,
      storedDates: storedBefore,
    });

    const metaFresh = Boolean(
      !force &&
      meta &&
      Number(meta.refDate) === Number(refDate) &&
      Number(meta.targetDays) >= targetDays &&
      Number(meta.builtDays ?? 0) >= targetDays,
    );

    if (metaFresh) {
      const count = await state.repo.getDailyVolumeCount();
      const closeCount = await state.repo.getDailyCloseCount();
      if (count > 0 && closeCount > 0) {
        state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
        state.closeMap = await state.repo.getDailyCloseMap();
        recomputeAll();
        return;
      }
    }

    const lastBuildMs = Date.parse(meta?.builtAt || meta?.updatedAt || '');
    const partialCooldown = Boolean(
      !force &&
      meta &&
      Number(meta.targetDays) >= targetDays &&
      Number(meta.builtDays ?? 0) < Number(meta.targetDays ?? 0) &&
      Number.isFinite(lastBuildMs) &&
      Date.now() - lastBuildMs < VOLUME_RETRY_COOLDOWN_MS,
    );
    if (partialCooldown && plan.storedCount > 0) {
      state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
      state.closeMap = await state.repo.getDailyCloseMap();
      recomputeAll();
      return;
    }

    if (!plan.orderedDates.length) {
      throw new Error('روز معاملاتی گذشته‌ای برای محاسبهٔ میانگین حجم پیدا نشد.');
    }

    const storedDates = new Set(storedBefore.map(Number));
    const entries = [];
    const successDates = [];
    const failures = [];

    const fetchDates = async (dates) => {
      await runPool(dates, 2, async (date) => {
        try {
          const payload = await api.getDailyMarketHistory(date);
          const dayEntries = [];
          for (const [rawInsCode, entryDate, volume, close, instrumentId] of extractDailyVolumes(
            payload,
            date,
          )) {
            const insCode =
              (instrumentId && state.insCodeByInsID.get(String(instrumentId))) || String(rawInsCode);
            if (!state.stocksByIns.has(String(insCode))) continue;
            dayEntries.push([String(insCode), entryDate, volume, close]);
          }
          if (dayEntries.length > 0) {
            entries.push(...dayEntries);
            successDates.push(date);
            storedDates.add(date);
          } else {
            failures.push(date);
          }
        } catch {
          failures.push(date);
        } finally {
          state.volumeBuild.done += 1;
          updateJobStatus();
        }
      });
    };

    const countStoredInOrder = () =>
      plan.orderedDates.reduce((count, date) => count + (storedDates.has(date) ? 1 : 0), 0);

    if (plan.missingWindowDates.length > 0) {
      state.volumeBuild = {
        running: true,
        done: 0,
        total: plan.missingWindowDates.length,
        error: null,
      };
      updateJobStatus();
      await fetchDates(plan.missingWindowDates);

      // اگر چند فایل پنجرهٔ اصلی ناموفق بودند، فقط به اندازهٔ همان کسری از روزهای قدیمی‌تر
      // جایگزین گرفته می‌شود؛ در قطعی/بلاک سرور، تاریخچه را تا انتها دانلود نمی‌کنیم.
      const shortfall = targetDays - countStoredInOrder();
      if (failures.length > 0 && shortfall > 0 && plan.replacementDates.length > 0) {
        const batch = plan.replacementDates.slice(0, shortfall);
        state.volumeBuild.total += batch.length;
        await fetchDates(batch);
      }
    }

    if (entries.length === 0 && countStoredInOrder() === 0) {
      throw new Error(
        'دریافت فایل‌های روزانه برای ساخت میانگین حجم ناموفق بود. اتصال اینترنت، تحریم یا VPN را بررسی کنید.',
      );
    }

    if (entries.length > 0) {
      await state.repo.upsertDailyVolumes(entries, VOLUME_HISTORY_KEEP_DAYS);
    }
    const freshStored = new Set((await state.repo.getDailyVolumeDates()).map(Number));
    const keptDates = plan.orderedDates.filter((date) => freshStored.has(date));
    const failedDates = [...new Set(failures)];
    const metaData = {
      refDate,
      targetDays,
      builtDays: keptDates.length,
      dates: keptDates,
      builtAt: new Date().toISOString(),
      failures: failedDates,
    };
    const savedAt = await state.repo.setSnapshot('volume_history_meta', metaData);
    state.volumeMeta = { ...metaData, updatedAt: savedAt };
    state.volumeFailedAt = 0;
    state.volumeMap = await state.repo.getVolumeMap(state.settings.volume_avg_days);
    state.closeMap = await state.repo.getDailyCloseMap();
    if (state.volumeBuild.running) {
      state.volumeBuild = {
        running: false,
        done: state.volumeBuild.done,
        total: state.volumeBuild.total,
        error: null,
      };
    }
    if (failedDates.length > 0) {
      state.derivedErrors.volumes = `دریافت ${formatNumber(failedDates.length)} فایل روزانه ناموفق بود؛ میانگین حجم با ${formatNumber(Math.min(keptDates.length, targetDays))} روز موجود محاسبه شد.`;
    } else {
      state.derivedErrors.volumes = null;
    }
    recomputeAll();
    updateJobStatus();
    requestViewRender();
  }
  return { kickVolumeJob, runVolumeJob };
}
