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
 *   initialProgress?: Record<string, any>,
 *   onChange?: (progress: Record<string, any>) => void,
 *   mergeOptions?: (previous: Record<string, any>, next: Record<string, any>) => Record<string, any>,
 *   onActivityChange?: (active: boolean) => void,
 * }} [options]
 */
export function createJobRunner({
  name = 'job',
  clock = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl: _clearTimeoutImpl = clearTimeout,
  successCooldownMs = 0,
  failureCooldownMs = 0,
  initialProgress = {},
  onChange = null,
  mergeOptions = null,
  onActivityChange = null,
} = {}) {
  let running = false;
  let active = false;
  let currentPromise = null;
  let pendingRun = null;
  let cooldownUntil = 0;
  let lastError = null;
  let lastSuccessAt = null;
  let lastErrorAt = null;
  let progress = { running: false, done: 0, total: 0, error: null, ...initialProgress };

  function emit() {
    if (typeof onChange !== 'function') return;
    try {
      onChange({ ...progress });
    } catch (error) {
      console.warn('Job runner listener failed', error);
    }
  }

  function setActive(next) {
    if (active === next) return;
    active = next;
    if (typeof onActivityChange !== 'function') return;
    try {
      onActivityChange(active);
    } catch (error) {
      console.warn('Job runner activity listener failed', error);
    }
  }

  function setProgress(patch = {}) {
    progress = { ...progress, ...patch };
    emit();
  }

  function waitDelay(ms) {
    if (!(ms > 0)) return Promise.resolve();
    return new Promise((resolve) => setTimeoutImpl(resolve, ms));
  }

  /**
   * @param {Record<string, any>} [options]
   * @returns {Record<string, any>}
   */
  function normalizeRunOptions(options = {}) {
    const source = options && typeof options === 'object' ? options : {};
    const { force = false, delayMs = 0, ...rest } = source;
    return {
      ...rest,
      force: Boolean(force),
      delayMs: Math.max(0, Number(delayMs) || 0),
    };
  }

  /**
   * @param {Record<string, any>} [previous]
   * @param {Record<string, any>} [next]
   * @returns {Record<string, any>}
   */
  function mergeRunOptions(previous, next) {
    const prev = normalizeRunOptions(previous);
    const nxt = normalizeRunOptions(next);
    /** @type {Record<string, any>} */
    const merged =
      typeof mergeOptions === 'function' ? mergeOptions({ ...prev }, { ...nxt }) || {} : { ...prev, ...nxt };
    return {
      ...merged,
      force: Boolean(prev.force || nxt.force || merged.force),
      delayMs: Math.max(Number(prev.delayMs) || 0, Number(nxt.delayMs) || 0, Number(merged.delayMs) || 0),
    };
  }

  async function execute(task, options) {
    const { delayMs = 0 } = options;
    running = true;
    setActive(true);
    lastError = null;
    progress = {
      ...progress,
      ...initialProgress,
      running: true,
      done: 0,
      total: 0,
      error: null,
    };
    emit();
    if (delayMs > 0) await waitDelay(delayMs);
    try {
      const value = await task({ setProgress, name, options });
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
        runner.run(next.task, next.options);
        if (!running) setActive(false);
      } else {
        setActive(false);
      }
    }
  }

  const runner = {
    name,
    get running() {
      return running;
    },
    get active() {
      return active;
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
     * @param {(ctx: {setProgress: Function, name: string, options: Record<string, any>}) => Promise<any> | any} task
     * @param {Record<string, any>} [options]
     */
    run(task, options = {}) {
      if (typeof task !== 'function') {
        return Promise.resolve({ ok: false, error: new TypeError('task must be a function') });
      }
      const normalized = normalizeRunOptions(options);
      if (running) {
        const merged = mergeRunOptions(pendingRun?.options ?? {}, normalized);
        pendingRun = { task, options: merged };
        return currentPromise;
      }
      if (!normalized.force && clock() < cooldownUntil) {
        return Promise.resolve({ ok: true, skipped: true });
      }
      currentPromise = execute(task, normalized);
      return currentPromise;
    },
    resetCooldown() {
      cooldownUntil = 0;
    },
  };

  return runner;
}
