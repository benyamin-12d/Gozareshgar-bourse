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
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatch(type) {
      for (const handler of [...(listeners.get(type) || [])]) handler();
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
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
    onRoleChange: (state, previous, reason) =>
      states.push({ ...state, reason, previous: previous ? { ...previous } : null }),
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
    expect(a.states.at(-1).previous).toBeNull();

    await b.coordinator.start();
    expect(b.coordinator.getState()).toMatchObject({ role: 'follower', mode: 'locks' });
    expect(a.coordinator.getState().role).toBe('leader');
    expect(b.states.at(-1).role).toBe('follower');
    expect(b.states.at(-1).previous).toBeNull();

    // Tab B requests takeover; tab A yields and B becomes leader.
    await b.coordinator.requestTakeover();
    await waitFor(() => b.coordinator.getState().role === 'leader');
    expect(a.coordinator.getState().role).toBe('follower');
    const bRoleChange = b.states.find((state) => state.role === 'leader');
    expect(bRoleChange).toBeTruthy();
    const aYield = a.states.find((state) => state.reason === 'takeover');
    expect(aYield).toMatchObject({
      role: 'follower',
      reason: 'takeover',
      previous: { role: 'leader', mode: 'locks', leaderPresent: true },
    });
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
    const leaderTimeout = d.states.find((state) => state.reason === 'leader-timeout');
    expect(leaderTimeout).toMatchObject({
      role: 'follower',
      leaderPresent: false,
      reason: 'leader-timeout',
      previous: { role: 'follower', mode: 'broadcast', leaderPresent: true },
    });
    await d.coordinator.requestTakeover();
    await waitFor(() => d.coordinator.getState().role === 'leader');
    d.coordinator.stop();
  });
});

describe('tab coordinator previous snapshot and duplicate leaders', () => {
  it('reports previous on duplicate-leader step-down', async () => {
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-a' });
    const b = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-b' });

    await Promise.all([a.coordinator.start(), b.coordinator.start()]);
    await waitFor(() => b.states.some((state) => state.reason === 'duplicate-leader'));
    const stepDown = b.states.find((state) => state.reason === 'duplicate-leader');
    expect(stepDown).toMatchObject({
      role: 'follower',
      reason: 'duplicate-leader',
      previous: { role: 'leader', mode: 'broadcast', leaderPresent: true },
    });
    expect(a.coordinator.getState().role).toBe('leader');
    expect(b.coordinator.getState().role).toBe('follower');

    a.coordinator.stop();
    b.coordinator.stop();
  });
});

describe('tab coordinator bfcache handling', () => {
  it('pagehide steps down a leader and pageshow re-acquires the lock when free', async () => {
    const locks = createFakeLocks();
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-a' });

    await a.coordinator.start();
    expect(a.coordinator.getState()).toMatchObject({ role: 'leader', mode: 'locks' });
    expect(a.windowRef.listenerCount('pagehide')).toBe(1);
    expect(a.windowRef.listenerCount('pageshow')).toBe(1);

    // Normal initial pageshow is a no-op (not suspended).
    const beforeInitialShow = a.states.length;
    a.windowRef.dispatch('pageshow');
    await wait(5);
    expect(a.states.length).toBe(beforeInitialShow);
    expect(a.coordinator.getState().role).toBe('leader');

    a.windowRef.dispatch('pagehide');
    expect(a.coordinator.getState()).toMatchObject({
      role: 'follower',
      leaderPresent: false,
      mode: 'locks',
    });
    expect(a.states.at(-1)).toMatchObject({
      role: 'follower',
      reason: 'pagehide',
      previous: { role: 'leader', mode: 'locks', leaderPresent: true },
    });

    // Duplicate pagehide must not emit again.
    a.windowRef.dispatch('pagehide');
    expect(a.states.filter((state) => state.reason === 'pagehide')).toHaveLength(1);

    await wait(0);
    a.windowRef.dispatch('pageshow');
    await waitFor(() => a.coordinator.getState().role === 'leader');
    expect(a.states.at(-1)).toMatchObject({
      role: 'leader',
      reason: 'resumed',
      previous: { role: 'follower', mode: 'locks', leaderPresent: false },
    });

    a.coordinator.stop();
  });

  it('pageshow becomes a follower when another tab holds the lock', async () => {
    const locks = createFakeLocks();
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-a' });
    const b = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-b' });

    await a.coordinator.start();
    await b.coordinator.start();
    expect(b.coordinator.getState().role).toBe('follower');

    a.windowRef.dispatch('pagehide');
    expect(a.coordinator.getState().role).toBe('follower');
    await waitFor(() => b.coordinator.getState().role === 'leader');

    a.windowRef.dispatch('pageshow');
    await waitFor(() => a.coordinator.getState().leaderPresent === true);
    expect(a.coordinator.getState()).toMatchObject({
      role: 'follower',
      leaderPresent: true,
      mode: 'locks',
    });
    expect(a.states.at(-1)).toMatchObject({
      role: 'follower',
      reason: 'resumed',
      previous: { role: 'follower', mode: 'locks', leaderPresent: false },
    });
    expect(b.coordinator.getState().role).toBe('leader');

    a.coordinator.stop();
    b.coordinator.stop();
  });

  it('broadcast mode re-elects leader on pageshow when no leader responds', async () => {
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks: null, channelFactory: hub.factory, tabId: 'tab-a' });
    await a.coordinator.start();
    expect(a.coordinator.getState().role).toBe('leader');

    a.windowRef.dispatch('pagehide');
    expect(a.coordinator.getState()).toMatchObject({
      role: 'follower',
      leaderPresent: false,
      mode: 'broadcast',
    });

    a.windowRef.dispatch('pageshow');
    await waitFor(() => a.coordinator.getState().role === 'leader');
    expect(a.states.at(-1)).toMatchObject({
      role: 'leader',
      reason: 'resumed',
      previous: { role: 'follower', mode: 'broadcast', leaderPresent: false },
    });

    // No stray timers after resume causing flapping.
    const emitCount = a.states.length;
    await wait(80);
    expect(a.coordinator.getState().role).toBe('leader');
    expect(a.states.length).toBe(emitCount);

    a.coordinator.stop();
  });

  it('broadcast mode pageshow becomes follower when another leader responds', async () => {
    const hub = createFakeChannelHub();
    const overrides = { heartbeatMs: 10000, probeTimeoutMs: 200 };
    const b = makeCoordinator({
      locks: null,
      channelFactory: hub.factory,
      tabId: 'tab-b',
      ...overrides,
    });
    await b.coordinator.start();
    expect(b.coordinator.getState()).toMatchObject({ role: 'leader', mode: 'broadcast' });
    const a = makeCoordinator({
      locks: null,
      channelFactory: hub.factory,
      tabId: 'tab-a',
      ...overrides,
    });
    await a.coordinator.start();
    expect(a.coordinator.getState()).toMatchObject({
      role: 'follower',
      leaderPresent: true,
      mode: 'broadcast',
    });

    a.windowRef.dispatch('pagehide');
    expect(a.coordinator.getState()).toMatchObject({ role: 'follower', leaderPresent: false });

    a.windowRef.dispatch('pageshow');
    await waitFor(() => a.coordinator.getState().leaderPresent === true);
    expect(a.coordinator.getState()).toMatchObject({
      role: 'follower',
      leaderPresent: true,
      mode: 'broadcast',
    });
    const resumed = a.states.find((state) => state.reason === 'resumed');
    expect(resumed).toMatchObject({
      role: 'follower',
      leaderPresent: true,
      reason: 'resumed',
      previous: { role: 'follower', mode: 'broadcast', leaderPresent: false },
    });
    expect(b.coordinator.getState().role).toBe('leader');

    a.coordinator.stop();
    b.coordinator.stop();
  });

  it('does not claim leadership if pagehide happens while an election probe is pending', async () => {
    const hub = createFakeChannelHub();
    const a = makeCoordinator({
      locks: null,
      channelFactory: hub.factory,
      tabId: 'tab-a',
      probeTimeoutMs: 30,
    });
    const starting = a.coordinator.start();
    a.windowRef.dispatch('pagehide');
    const state = await starting;
    expect(state.role).toBe('follower');
    expect(a.coordinator.getState().role).toBe('follower');

    a.windowRef.dispatch('pageshow');
    await waitFor(() => a.coordinator.getState().role === 'leader');
    expect(a.states.at(-1)).toMatchObject({ role: 'leader', reason: 'resumed' });
    a.coordinator.stop();
  });

  it('stop is idempotent and removes both page listeners', async () => {
    const locks = createFakeLocks();
    const hub = createFakeChannelHub();
    const a = makeCoordinator({ locks, channelFactory: hub.factory, tabId: 'tab-a' });
    await a.coordinator.start();
    expect(a.windowRef.listenerCount('pagehide')).toBe(1);
    expect(a.windowRef.listenerCount('pageshow')).toBe(1);

    a.coordinator.stop();
    a.coordinator.stop();
    expect(a.windowRef.listenerCount('pagehide')).toBe(0);
    expect(a.windowRef.listenerCount('pageshow')).toBe(0);

    const emittedAfterStop = a.states.length;
    a.windowRef.dispatch('pageshow');
    a.windowRef.dispatch('pagehide');
    await wait(20);
    expect(a.states.length).toBe(emittedAfterStop);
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
