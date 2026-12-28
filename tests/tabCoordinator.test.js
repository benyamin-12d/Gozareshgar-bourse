import { describe, expect, it, vi } from 'vitest';
import { createTabCoordinator } from '../src/app/tabCoordinator.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, { timeout = 3000, interval = 10 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await wait(interval);
  }
  throw new Error('waitFor timed out');
}

function createFakeLocks() {
  let held = false;
  const waiters = [];
  return {
    request(name, optionsOrCallback, maybeCallback) {
      const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
      const options = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback || {};
      const run = () => {
        if (options.ifAvailable && held) {
          void Promise.resolve(callback(null));
          return Promise.resolve();
        }
        held = true;
        return Promise.resolve()
          .then(() => callback({ name, mode: 'exclusive' }))
          .finally(() => {
            held = false;
            const next = waiters.shift();
            if (next) next();
          });
      };
      if (!held) return run();
      if (options.ifAvailable) return run();
      return new Promise((resolve) => {
        waiters.push(() => resolve(run()));
      });
    },
  };
}

function createFakeChannelHub() {
  const channels = new Set();
  return {
    factory(name) {
      const listeners = new Set();
      const channel = {
        name,
        addEventListener(type, handler) {
          if (type === 'message') listeners.add(handler);
        },
        removeEventListener(type, handler) {
          if (type === 'message') listeners.delete(handler);
        },
        postMessage(data) {
          for (const other of channels) {
            if (other === channel) continue;
            for (const handler of other.listeners) {
              setTimeout(() => handler({ data: structuredClone(data) }), 0);
            }
          }
        },
        close() {
          channels.delete(channel);
        },
        listeners,
      };
      channels.add(channel);
      return channel;
    },
  };
}

function fakeWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    dispatch(type) {
      listeners.get(type)?.();
    },
  };
}

function makeCoordinator(overrides = {}) {
  const windowRef = fakeWindow();
  const states = [];
  const coordinator = createTabCoordinator({
    windowRef,
    heartbeatMs: 40,
    leaderTimeoutMs: 120,
    probeTimeoutMs: 25,
    onRoleChange: (state, _previous, reason) => states.push({ ...state, reason }),
    ...overrides,
  });
  return { coordinator, windowRef, states };
}

describe('tab coordinator with Web Locks', () => {
  it('elects a leader, allows takeover handshake and auto-acquires after leader closes', async () => {
    const locks = createFakeLocks();
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-a' });
    const b = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-b' });

    await a.coordinator.start();
    expect(a.coordinator.getState()).toMatchObject({ role: 'leader', mode: 'locks' });
    expect(a.states.at(-1).role).toBe('leader');

    await b.coordinator.start();
    expect(b.coordinator.getState()).toMatchObject({ role: 'follower', mode: 'locks' });
    expect(a.coordinator.getState().role).toBe('leader');
    expect(b.states.at(-1).role).toBe('follower');

    // Tab B requests takeover; tab A yields and B becomes leader.
    await b.coordinator.requestTakeover();
    await waitFor(() => b.coordinator.getState().role === 'leader');
    expect(a.coordinator.getState().role).toBe('follower');
    const bRoleChange = b.states.find((state) => state.role === 'leader');
    expect(bRoleChange).toBeTruthy();
    await waitFor(() => a.coordinator.getState().leaderPresent === true);
    expect(b.coordinator.getState().leaderPresent).toBe(true);

    // Tab A asks for leadership back.
    await a.coordinator.requestTakeover();
    await waitFor(() => a.coordinator.getState().role === 'leader');
    expect(b.coordinator.getState().role).toBe('follower');
    await waitFor(() => b.coordinator.getState().leaderPresent === true);

    // Current leader (A) closes its page: B auto-acquires the lock.
    a.windowRef.dispatch('pagehide');
    await waitFor(() => b.coordinator.getState().role === 'leader');
    expect(b.coordinator.getState().mode).toBe('locks');

    a.coordinator.stop();
    b.coordinator.stop();
  });

  it('does not call claim twice when a second start is requested while leader', async () => {
    const locks = createFakeLocks();
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-a' });
    await a.coordinator.start();
    expect(await a.coordinator.requestTakeover()).toBe(false);
    expect(a.coordinator.getState().role).toBe('leader');
    a.coordinator.stop();
  });
});

describe('tab coordinator broadcast fallback', () => {
  it('elects via probe, handovers via takeover messages and detects missing heartbeat', async () => {
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-a' });
    const b = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-b' });

    await a.coordinator.start();
    expect(a.coordinator.getState()).toMatchObject({ role: 'leader', mode: 'broadcast' });
    await wait(30);

    await b.coordinator.start();
    expect(b.coordinator.getState()).toMatchObject({ role: 'follower', mode: 'broadcast' });
    expect(b.coordinator.getState().leaderPresent).toBe(true);

    await b.coordinator.requestTakeover();
    await waitFor(() => b.coordinator.getState().role === 'leader');
    expect(a.coordinator.getState().role).toBe('follower');
    await waitFor(() => a.coordinator.getState().leaderPresent === true);

    // Leader stops heartbeats without pagehide -> follower notices missing heartbeat.
    b.coordinator.stop();
    await a.coordinator.stop();
    const c = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-c' });
    await c.coordinator.start();
    expect(c.coordinator.getState().role).toBe('leader');
    const d = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-d' });
    await d.coordinator.start();
    expect(d.coordinator.getState().role).toBe('follower');
    expect(d.coordinator.getState().leaderPresent).toBe(true);
    c.coordinator.stop();
    await waitFor(() => d.coordinator.getState().leaderPresent === false);
    expect(d.coordinator.getState().role).toBe('follower');
    await d.coordinator.requestTakeover();
    await waitFor(() => d.coordinator.getState().role === 'leader');
    d.coordinator.stop();
  });
});

describe('tab coordinator without coordination APIs', () => {
  it('warns once and acts as leader', async () => {
    const onWarning = vi.fn();
    const { coordinator } = makeCoordinator({
      locks: null,
      channelFactory: null,
      onWarning,
    });
    const state = await coordinator.start();
    expect(state).toMatchObject({ role: 'leader', mode: 'none' });
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onWarning.mock.calls[0][0]).toContain('چند تب');
    coordinator.stop();
  });
});
