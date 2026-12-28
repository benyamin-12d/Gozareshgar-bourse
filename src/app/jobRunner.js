/**
 * اجراکنندهٔ عمومی کارهای پس‌زمینه:
 * - single-flight: هر لحظه فقط یک اجرا
 * - pending re-run: درخواست‌های زمان اجرا در پایان دوباره اجرا می‌شوند
 * - cooldown/backoff: پس از خطا (و در صورت تنظیم، پس از موفقیت) تا مدتی اجرا نمی‌شود
 * - force: عبور از cooldown
 * - progress: گزارش پیشرفت با onChange
 *
 * @param {{
 *   name?: string,
 *   clock?: () => number,
 *   setTimeoutImpl?: typeof setTimeout,
 *   clearTimeoutImpl?: typeof clearTimeout,
 *   successCooldownMs?: number,
 *   failureCooldownMs?: number,
 *   initialProgress?: object,
 *   onChange?: (progress: object) => void,
 * }} [options]
 */
export function createJobRunner({
  name = 'job',
  clock = () => Date.now(),
  setTimeoutImpl = setTimeout,
  successCooldownMs = 0,
  failureCooldownMs = 0,
  initialProgress = {},
  onChange = null,
} = {}) {
  let running = false;
  let currentPromise = null;
  let pendingRun = null;
  let cooldownUntil = 0;
  let lastError = null;
  let lastSuccessAt = null;
  let lastErrorAt = null;
  let progress = { running: false, done: 0, total: 0, error: null, ...initialProgress };

  function emit() {
    if (typeof onChange === 'function') onChange({ ...progress });
  }

  function setProgress(patch = {}) {
    progress = { ...progress, ...patch };
    emit();
  }

  function waitDelay(ms) {
    if (!(ms > 0)) return Promise.resolve();
    return new Promise((resolve) => setTimeoutImpl(resolve, ms));
  }

  async function execute(task, { delayMs = 0 } = {}) {
    running = true;
    lastError = null;
    progress = {
      ...initialProgress,
      ...progress,
      running: true,
      done: 0,
      total: 0,
      error: null,
    };
    emit();
    if (delayMs > 0) await waitDelay(delayMs);
    try {
      const value = await task({ setProgress, name });
      cooldownUntil = clock() + Math.max(0, Number(successCooldownMs) || 0);
      lastSuccessAt = clock();
      progress = { ...progress, running: false, error: null };
      emit();
      return { ok: true, value };
    } catch (error) {
      lastError = error;
      lastErrorAt = clock();
      cooldownUntil = clock() + Math.max(0, Number(failureCooldownMs) || 0);
      progress = {
        ...progress,
        running: false,
        error: error?.message || String(error),
      };
      emit();
      return { ok: false, error };
    } finally {
      running = false;
      currentPromise = null;
      const next = pendingRun;
      pendingRun = null;
      if (next) {
        runner.run(next.task, next.options).catch(() => {});
      }
    }
  }

  const runner = {
    name,
    get running() {
      return running;
    },
    get progress() {
      return { ...progress };
    },
    get lastError() {
      return lastError;
    },
    get lastSuccessAt() {
      return lastSuccessAt;
    },
    get lastErrorAt() {
      return lastErrorAt;
    },
    get cooldownUntil() {
      return cooldownUntil;
    },
    setProgress,
    /**
     * @param {(ctx: {setProgress: Function, name: string}) => Promise<any> | any} task
     * @param {{force?: boolean, delayMs?: number}} [options]
     */
    run(task, { force = false, delayMs = 0 } = {}) {
      if (typeof task !== 'function') {
        return Promise.resolve({ ok: false, error: new TypeError('task must be a function') });
      }
      if (running) {
        const options = pendingRun?.options ?? { force: false, delayMs };
        pendingRun = {
          task,
          options: {
            force: Boolean(options.force || force),
            delayMs: Math.max(options.delayMs || 0, delayMs),
          },
        };
        return currentPromise;
      }
      if (!force && clock() < cooldownUntil) {
        return Promise.resolve({ ok: true, skipped: true });
      }
      currentPromise = execute(task, { delayMs });
      return currentPromise;
    },
    resetCooldown() {
      cooldownUntil = 0;
    },
  };

  return runner;
}
