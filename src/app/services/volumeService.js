import { extractDailyVolumes } from '../../domain/normalize.js';
import { rankVolumeHistoryDates } from '../../domain/volumeHistory.js';
import { formatNumber } from '../../utils/format.js';
import { createJobRunner } from '../jobRunner.js';
import { VOLUME_JOB } from '../jobConfig.js';

export function createVolumeService(deps) {
  const {
    store,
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

  const runner = createJobRunner({
    name: 'volume',
    failureCooldownMs: VOLUME_JOB.failureCooldownMs,
    initialProgress: { running: false, done: 0, total: 0, error: null },
    mergeOptions: (previous, next) => ({
      force: Boolean(previous.force || next.force),
      delayMs: Math.max(Number(previous.delayMs) || 0, Number(next.delayMs) || 0),
      minDays: Math.max(0, Math.floor(Number(previous.minDays) || 0), Math.floor(Number(next.minDays) || 0)),
    }),
    onChange: (progress) => {
      store.setState({
        volumeBuild: {
          running: progress.running,
          done: progress.done,
          total: progress.total,
          error: progress.error,
        },
      });
      updateJobStatus();
    },
    onActivityChange: (active) => {
      if (!active) store.setState({ jobs: { ...state.jobs, volumes: null } });
    },
  });

  function kickVolumeJob({ force = false, minDays = 0 } = {}) {
    if (state.jobs.volumes) {
      const requested = Math.max(0, Math.floor(Number(minDays) || 0));
      const builtDays = Number(state.volumeMeta?.builtDays) || 0;
      if (force || requested > builtDays) {
        const task = createVolumeTask();
        runner.run(task, { force, minDays: requested }).catch(() => {});
      }
      return state.jobs.volumes;
    }
    if (runner.running) return Promise.resolve();
    if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return Promise.resolve();
    if (!force && state.volumeFailedAt && Date.now() - state.volumeFailedAt < VOLUME_JOB.failureCooldownMs) {
      return Promise.resolve();
    }
    const task = createVolumeTask();
    const job = runner.run(task, { force, minDays }).then((result) => result);
    if (runner.running) {
      store.setState({ jobs: { ...state.jobs, volumes: job } });
    }
    return job;
  }

  function createVolumeTask() {
    return async (ctx) => {
      const force = Boolean(ctx.options.force);
      const minDays = Math.max(0, Math.floor(Number(ctx.options.minDays) || 0));
      if (!state.ready || !state.repo || !isOnline() || !state.stocks.length) return;
      try {
        await runVolumeJobCore(force, minDays, ctx);
      } catch (error) {
        const message = toPersianErrorMessage(error);
        store.mutate((draft) => {
          draft.volumeFailedAt = Date.now();
          draft.derivedErrors.volumes = message;
        });
        updateJobStatus();
        showToast('ساخت میانگین حجم ناموفق بود؛ در به‌روزرسانی بعدی دوباره تلاش می‌شود.', 'warning');
        throw new Error(message);
      }
    };
  }

  async function runVolumeJobCore(force, minDays = 0, ctx = null) {
    const setBuildProgress = (patch) => {
      if (ctx) ctx.setProgress(patch);
      else store.setState({ volumeBuild: { ...state.volumeBuild, ...patch } });
    };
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
        store.setState({
          volumeMap: await state.repo.getVolumeMap(state.settings.volume_avg_days),
          closeMap: await state.repo.getDailyCloseMap(),
          volumeFailedAt: 0,
        });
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
      Date.now() - lastBuildMs < VOLUME_JOB.partialRefreshCooldownMs,
    );
    if (partialCooldown && plan.storedCount > 0) {
      store.setState({
        volumeMap: await state.repo.getVolumeMap(state.settings.volume_avg_days),
        closeMap: await state.repo.getDailyCloseMap(),
        volumeFailedAt: 0,
      });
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
    let done = 0;
    let total = plan.missingWindowDates.length;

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
          done += 1;
          setBuildProgress({ done });
          updateJobStatus();
        }
      });
    };

    const countStoredInOrder = () =>
      plan.orderedDates.reduce((count, date) => count + (storedDates.has(date) ? 1 : 0), 0);

    if (plan.missingWindowDates.length > 0) {
      setBuildProgress({
        running: true,
        done: 0,
        total: plan.missingWindowDates.length,
        error: null,
      });
      updateJobStatus();
      await fetchDates(plan.missingWindowDates);

      // اگر چند فایل پنجرهٔ اصلی ناموفق بودند، فقط به اندازهٔ همان کسری از روزهای قدیمی‌تر
      // جایگزین گرفته می‌شود؛ در قطعی/بلاک سرور، تاریخچه را تا انتها دانلود نمی‌کنیم.
      const shortfall = targetDays - countStoredInOrder();
      if (failures.length > 0 && shortfall > 0 && plan.replacementDates.length > 0) {
        const batch = plan.replacementDates.slice(0, shortfall);
        total += batch.length;
        setBuildProgress({ total });
        await fetchDates(batch);
      }
    }

    if (entries.length === 0 && countStoredInOrder() === 0) {
      throw new Error(
        'دریافت فایل‌های روزانه برای ساخت میانگین حجم ناموفق بود. اتصال اینترنت، تحریم یا VPN را بررسی کنید.',
      );
    }

    if (entries.length > 0) {
      await state.repo.upsertDailyVolumes(entries, VOLUME_JOB.keepDays);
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
    store.setState({
      volumeMeta: { ...metaData, updatedAt: savedAt },
      volumeFailedAt: 0,
    });
    store.setState({
      volumeMap: await state.repo.getVolumeMap(state.settings.volume_avg_days),
      closeMap: await state.repo.getDailyCloseMap(),
    });
    setBuildProgress({ running: false, done, total, error: null });
    if (failedDates.length > 0) {
      store.mutate((draft) => {
        draft.derivedErrors.volumes = `دریافت ${formatNumber(failedDates.length)} فایل روزانه ناموفق بود؛ میانگین حجم با ${formatNumber(Math.min(keptDates.length, targetDays))} روز موجود محاسبه شد.`;
      });
    } else {
      store.mutate((draft) => {
        draft.derivedErrors.volumes = null;
      });
    }
    recomputeAll();
    updateJobStatus();
    requestViewRender();
  }

  async function runVolumeJob(force, minDays = 0) {
    await runVolumeJobCore(force, minDays, null);
  }
  return { kickVolumeJob, runVolumeJob };
}
