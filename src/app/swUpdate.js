/**
 * وضعیت به‌روزرسانی service worker:
 * idle -> registering -> ready -> waiting -> applying
 * @param {{status: string, waiting: boolean, applying: boolean, error: string|null}} snapshot
 * @param {{type: string, error?: string, waiting?: boolean}} action
 */
export function swUpdateReducer(snapshot, action) {
  switch (action?.type) {
    case 'unsupported':
      return { ...snapshot, status: 'unsupported', waiting: false, error: null };
    case 'registering':
      return { ...snapshot, status: 'registering', error: null };
    case 'registered':
      return {
        ...snapshot,
        status: action.waiting ? 'waiting' : 'ready',
        waiting: Boolean(action.waiting),
        error: null,
      };
    case 'waiting':
      return { ...snapshot, status: 'waiting', waiting: true, error: null };
    case 'no-waiting':
      return { ...snapshot, status: 'ready', waiting: false };
    case 'applying':
      return { ...snapshot, status: 'applying', applying: true };
    case 'error':
      return { ...snapshot, status: 'error', error: action.error || 'خطای نامشخص' };
    default:
      return snapshot;
  }
}

export function initialSwState() {
  return { status: 'idle', waiting: false, applying: false, error: null };
}

/**
 * کنترلر به‌روزرسانی SW: ثبت، تشخیص نسخهٔ در انتظار، درخواست SKIP_WAITING و reload یک‌باره.
 * @param {{
 *   container?: any,
 *   windowRef?: any,
 *   documentRef?: any,
 *   register?: () => Promise<any>,
 *   now?: () => number,
 *   updateIntervalMs?: number,
 *   setIntervalFn?: typeof setInterval,
 *   clearIntervalFn?: typeof clearInterval,
 * }} [options]
 */
export function createSwUpdateController({
  container = globalThis.navigator?.serviceWorker,
  windowRef = globalThis.window,
  documentRef = globalThis.document,
  register,
  now = () => Date.now(),
  updateIntervalMs = 60 * 60 * 1000,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  let snapshot = initialSwState();
  const listeners = new Set();
  let registration = null;
  let hadController = false;
  let reloading = false;
  let lastUpdateCheck = 0;
  let intervalId = null;

  function notify() {
    for (const listener of listeners) {
      try {
        listener({ ...snapshot });
      } catch {
        // listener errors must not break SW lifecycle
      }
    }
  }

  function dispatch(action) {
    snapshot = swUpdateReducer(snapshot, action);
    notify();
  }

  function trackWaiting() {
    if (registration?.waiting) dispatch({ type: 'waiting' });
  }

  function onControllerChange() {
    if (!hadController) {
      // اولین نصب: clients.claim کنترل را می‌گیرد و نباید reload شود.
      hadController = true;
      return;
    }
    if (snapshot.applying && !reloading) {
      reloading = true;
      windowRef?.location?.reload?.();
    }
  }

  async function checkForUpdate({ force = false } = {}) {
    if (!registration) return false;
    if (!force && now() - lastUpdateCheck < updateIntervalMs) return false;
    lastUpdateCheck = now();
    try {
      await registration.update();
      trackWaiting();
      return true;
    } catch {
      return false;
    }
  }

  function onVisibilityChange() {
    if (documentRef?.visibilityState === 'visible') {
      void checkForUpdate();
    }
  }

  function onUpdateFound() {
    const installing = registration?.installing;
    if (!installing || typeof installing.addEventListener !== 'function') return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') {
        if (registration.waiting) dispatch({ type: 'waiting' });
      } else if (installing.state === 'activated') {
        dispatch({ type: 'no-waiting' });
      }
    });
  }

  async function start() {
    if (!container || typeof container.addEventListener !== 'function') {
      dispatch({ type: 'unsupported' });
      return;
    }
    hadController = Boolean(container.controller);
    container.addEventListener('controllerchange', onControllerChange);
    windowRef?.addEventListener?.('visibilitychange', onVisibilityChange);
    if (typeof register !== 'function') {
      dispatch({ type: 'unsupported' });
      return;
    }
    dispatch({ type: 'registering' });
    try {
      registration = await register();
      const waiting = Boolean(registration?.waiting);
      dispatch({ type: 'registered', waiting });
      if (typeof registration?.addEventListener === 'function') {
        registration.addEventListener('updatefound', onUpdateFound);
      }
      if (intervalId === null && updateIntervalMs > 0) {
        intervalId = setIntervalFn(() => {
          if (documentRef?.visibilityState !== 'hidden') {
            void checkForUpdate();
          }
        }, updateIntervalMs);
        intervalId?.unref?.();
      }
    } catch (error) {
      dispatch({ type: 'error', error: error?.message || String(error) });
    }
  }

  function applyUpdate() {
    if (!registration?.waiting) return false;
    dispatch({ type: 'applying' });
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    return true;
  }

  function stop() {
    container?.removeEventListener?.('controllerchange', onControllerChange);
    windowRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  }

  return {
    start,
    stop,
    applyUpdate,
    checkForUpdate,
    getState: () => ({ ...snapshot }),
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
