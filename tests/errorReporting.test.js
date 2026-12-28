import { describe, expect, it, vi } from 'vitest';
import { installErrorHandlers } from '../src/app/errorReporting.js';

function fakeTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    dispatch(type, event) {
      listeners.get(type)?.(event);
    },
  };
}

describe('installErrorHandlers', () => {
  it('records errors and rejected promises and shows a non-blocking notice', () => {
    const state = {};
    const showToast = vi.fn();
    const target = fakeTarget();
    let now = new Date('2026-12-23T06:30:00.000Z');
    const uninstall = installErrorHandlers({ state, showToast, target, now: () => now });

    target.dispatch('error', { error: new Error('boom') });
    expect(state.lastInternalError).toMatchObject({ source: 'error', message: 'boom' });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][1]).toBe('error');

    now = new Date('2026-12-23T06:30:06.000Z');
    target.dispatch('unhandledrejection', { reason: new Error('rejected') });
    expect(state.lastInternalError).toMatchObject({ source: 'unhandledrejection', message: 'rejected' });
    expect(showToast).toHaveBeenCalledTimes(2);

    uninstall();
    target.dispatch('error', { error: new Error('after uninstall') });
    expect(showToast).toHaveBeenCalledTimes(2);
  });

  it('deduplicates repeated identical errors within a short window and ignores AbortError', () => {
    const state = {};
    const showToast = vi.fn();
    const target = fakeTarget();
    let stamp = 1000;
    installErrorHandlers({ state, showToast, target, now: () => new Date(stamp) });

    target.dispatch('error', { error: new Error('same') });
    stamp = 2000;
    target.dispatch('error', { error: new Error('same') });
    expect(showToast).toHaveBeenCalledTimes(1);

    stamp = 9000;
    target.dispatch('error', { error: new Error('same') });
    expect(showToast).toHaveBeenCalledTimes(2);

    target.dispatch('error', { error: { name: 'AbortError', message: 'aborted' } });
    expect(showToast).toHaveBeenCalledTimes(2);
  });

  it('is a no-op without an event target', () => {
    const uninstall = installErrorHandlers({ state: {}, showToast: vi.fn(), target: null });
    expect(() => uninstall()).not.toThrow();
  });
});
