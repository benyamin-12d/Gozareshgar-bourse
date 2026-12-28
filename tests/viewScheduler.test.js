import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../src/app/initialState.js';
import { createStore } from '../src/app/store.js';
import { createViewService } from '../src/app/view.js';

function fakeElement() {
  return {
    innerHTML: '',
    textContent: '',
    hidden: false,
    classList: { toggle: () => {}, add: () => {}, remove: () => {} },
    querySelector: () => null,
    contains: () => false,
  };
}

function installFakeDom() {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, fakeElement());
    return elements.get(id);
  };
  globalThis.document = {
    title: '',
    getElementById: get,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    activeElement: null,
    documentElement: { classList: { toggle: () => {} } },
    body: { classList: { toggle: () => {} } },
    visibilityState: 'visible',
  };
  globalThis.window = { scrollTo: () => {}, addEventListener: () => {} };
  const frames = [];
  globalThis.requestAnimationFrame = (cb) => {
    frames.push(cb);
    return frames.length;
  };
  globalThis.cancelAnimationFrame = vi.fn();
  return { elements, frames, get };
}

describe('view render scheduler integration', () => {
  let dom;
  let store;
  let state;
  let view;

  beforeEach(() => {
    dom = installFakeDom();
    store = createStore(createInitialState());
    state = store.getState();
    view = createViewService({
      store,
      state,
      isOnline: () => true,
      fallbackLocalStatus: () => ({ code: 'closed', label: 'بسته', isOpen: false, source: 'local' }),
      recomputeRadar: () => {},
      refreshMarket: () => {},
      checkMarketStatusLight: () => {},
      maybeRetryOfficialDaily: () => {},
      kickWatchlistJob: () => {},
      kickSectorJob: () => {},
      kickVolumeJob: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not schedule when not ready and coalesces requests when ready', () => {
    expect(view.requestViewRender()).toBe(false);
    expect(dom.frames).toHaveLength(0);

    store.setState({ ready: true, view: 'daily' });
    expect(view.requestViewRender()).toBe(true);
    expect(view.requestViewRender()).toBe(false);
    expect(dom.frames).toHaveLength(1);
    dom.frames.shift()();
    expect(dom.get('view-root').innerHTML).toContain('واچ‌لیست شما خالی است');
  });

  it('defers while an overlay is open and flushes after closing', () => {
    store.setState({ ready: true, view: 'daily', ui: { ...state.ui, modal: { type: 'diagnostics' } } });
    expect(view.requestViewRender()).toBe(false);
    expect(view.scheduler.pending).toBe(true);
    expect(dom.frames).toHaveLength(0);

    store.setState({ ui: { ...state.ui, modal: null } });
    view.renderOverlays();
    expect(dom.frames).toHaveLength(1);
    dom.frames.shift()();
    expect(dom.get('view-root').innerHTML).toContain('واچ‌لیست شما خالی است');
    expect(view.scheduler.pending).toBe(false);
  });

  it('cancels a pending frame when rendering immediately', () => {
    store.setState({ ready: true, view: 'daily' });
    expect(view.requestViewRender()).toBe(true);
    expect(dom.frames).toHaveLength(1);
    view.renderCurrentView();
    expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
  });
});
