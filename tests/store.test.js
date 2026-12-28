import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../src/app/store.js';

describe('createStore', () => {
  it('updates fields in place and notifies subscribers only on real changes', () => {
    const initial = { a: 1, b: { nested: true } };
    const store = createStore(initial);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.getState()).toBe(initial);

    store.setState({ a: 1 });
    expect(listener).not.toHaveBeenCalled();

    store.setState({ a: 2 });
    expect(initial.a).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(initial);

    store.update((state) => ({ b: state.b, a: 3 }));
    expect(store.getState().a).toBe(3);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    store.setState({ a: 4 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('returns the same state for empty or identical patches', () => {
    const store = createStore({ x: 1 });
    expect(store.setState(null)).toBe(store.getState());
    expect(store.update(null)).toBe(store.getState());
    expect(store.subscribe(null)()).toBeUndefined();
    expect(store.setState({ x: 1 })).toBe(store.getState());
  });

  it('continues notifying other listeners if one throws', () => {
    const store = createStore({ x: 0 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = vi.fn();
    store.subscribe(() => {
      throw new Error('bad listener');
    });
    store.subscribe(good);
    store.setState({ x: 1 });
    expect(good).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
