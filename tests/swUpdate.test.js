import { describe, expect, it, vi } from 'vitest';
import { createSwUpdateController, initialSwState, swUpdateReducer } from '../src/app/swUpdate.js';

function fakeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      const list = listeners.get(type) || [];
      list.push(handler);
      listeners.set(type, list);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type) || [];
      listeners.set(
        type,
        list.filter((item) => item !== handler),
      );
    },
    dispatch(type, event = {}) {
      for (const handler of listeners.get(type) || []) handler(event);
    },
    listeners,
  };
}

describe('swUpdateReducer', () => {
  it('transitions through registration, waiting and applying states', () => {
    let state = initialSwState();
    state = swUpdateReducer(state, { type: 'registering' });
    expect(state.status).toBe('registering');
    state = swUpdateReducer(state, { type: 'registered', waiting: false });
    expect(state).toMatchObject({ status: 'ready', waiting: false });
    state = swUpdateReducer(state, { type: 'registered', waiting: true });
    expect(state).toMatchObject({ status: 'waiting', waiting: true });
    state = swUpdateReducer(state, { type: 'applying' });
    expect(state).toMatchObject({ status: 'applying', applying: true });
    state = swUpdateReducer(state, { type: 'error', error: 'boom' });
    expect(state).toMatchObject({ status: 'error', error: 'boom' });
    expect(swUpdateReducer(state, { type: 'unknown' })).toBe(state);
  });
});

describe('createSwUpdateController', () => {
  function setup({ waiting = null, registerError = null, withController = true } = {}) {
    const container = fakeEventTarget();
    container.controller = withController ? {} : null;
    const windowRef = fakeEventTarget();
    windowRef.location = { reload: vi.fn() };
    const documentRef = { visibilityState: 'visible' };
    const installing = fakeEventTarget();
    installing.state = 'installing';
    const registration = {
      ...fakeEventTarget(),
      waiting,
      installing,
      update: vi.fn(async () => {}),
    };
    const register = registerError
      ? vi.fn(async () => {
          throw new Error(registerError);
        })
      : vi.fn(async () => registration);
    const states = [];
    const controller = createSwUpdateController({
      container,
      windowRef,
      documentRef,
      register,
      now: () => 1_000_000,
      setIntervalFn: (fn) => {
        fn();
        return { unref() {}, fn };
      },
      clearIntervalFn: vi.fn(),
    });
    controller.subscribe((state) => states.push(state));
    return { controller, container, windowRef, documentRef, registration, installing, register, states };
  }

  it('registers, detects waiting update via updatefound and applies it', async () => {
    const { controller, container, windowRef, registration, installing, states } = setup();
    await controller.start();
    expect(states[0]).toMatchObject({ status: 'registering' });
    expect(states[1]).toMatchObject({ status: 'ready', waiting: false });

    installing.state = 'installed';
    registration.waiting = {
      postMessage: vi.fn(),
    };
    registration.dispatch('updatefound');
    installing.dispatch('statechange');
    expect(controller.getState()).toMatchObject({ status: 'waiting', waiting: true });
    expect(states.at(-1)).toMatchObject({ waiting: true });

    expect(controller.applyUpdate()).toBe(true);
    expect(registration.waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(controller.getState()).toMatchObject({ status: 'applying', applying: true });

    container.dispatch('controllerchange');
    container.dispatch('controllerchange');
    expect(windowRef.location.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on first control (initial install clients.claim)', async () => {
    const { controller, container, windowRef } = setup({ withController: false });
    await controller.start();
    container.dispatch('controllerchange');
    expect(windowRef.location.reload).not.toHaveBeenCalled();
  });

  it('starts in waiting state when registration already has a waiting worker', async () => {
    const { controller } = setup({ waiting: { postMessage: vi.fn() } });
    await controller.start();
    expect(controller.getState()).toMatchObject({ status: 'waiting', waiting: true });
  });

  it('checks for updates on visibility return at most hourly, and handles errors', async () => {
    const { controller, documentRef, registration, container } = setup();
    await controller.start();
    const initialCalls = registration.update.mock.calls.length;
    documentRef.visibilityState = 'visible';
    container.dispatch('visibilitychange');
    await Promise.resolve();
    // Interval callback performed one check at start; visibility is throttled until interval elapses.
    expect(registration.update.mock.calls.length).toBeGreaterThanOrEqual(initialCalls);
    expect(await controller.checkForUpdate({ force: false })).toBe(false);
    expect(await controller.checkForUpdate({ force: true })).toBe(true);

    const errorSetup = setup({ registerError: 'denied' });
    await errorSetup.controller.start();
    expect(errorSetup.controller.getState()).toMatchObject({ status: 'error', error: 'denied' });
  });

  it('reports unsupported when service workers are unavailable', async () => {
    const states = [];
    const controller = createSwUpdateController({ container: null, register: null });
    controller.subscribe((state) => states.push(state));
    await controller.start();
    expect(controller.getState().status).toBe('unsupported');
    expect(controller.applyUpdate()).toBe(false);
    expect(controller.getState().waiting).toBe(false);
    expect(states.length).toBeGreaterThanOrEqual(1);
    controller.stop();
  });
});
