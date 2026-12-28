/**
 * Store سبک با آبونمان؛ state یک شیء پایدار است و setState فقط فیلدها را به‌روز می‌کند
 * تا ارجاع‌های موجود به state معتبر بمانند.
 * @template T
 * @param {T} initialState
 */
export function createStore(initialState) {
  const state = initialState;
  const listeners = new Set();

  function shallowEqualPatch(current, patch) {
    if (!patch || typeof patch !== 'object') return true;
    let equal = true;
    for (const key of Object.keys(patch)) {
      if (!Object.is(current[key], patch[key])) {
        equal = false;
        break;
      }
    }
    return equal;
  }

  function notify() {
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch (error) {
        console.warn('Store listener failed', error);
      }
    }
  }

  const store = {
    getState() {
      return state;
    },
    setState(patchOrUpdater) {
      const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(state) : patchOrUpdater;
      if (shallowEqualPatch(state, patch)) return state;
      Object.assign(state, patch);
      notify();
      return state;
    },
    mutate(mutator) {
      if (typeof mutator !== 'function') return state;
      mutator(state);
      notify();
      return state;
    },
    update(updater) {
      if (typeof updater !== 'function') return state;
      return store.setState(updater(state));
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}
