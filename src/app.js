import wasmUrl from 'wa-sqlite/dist/wa-sqlite-async.wasm?url';
import { api as defaultApi } from './api.js';
import { createAppServices } from './app/container.js';
import { installErrorHandlers } from './app/errorReporting.js';
import { createInitialState } from './app/initialState.js';
import { detectIOS } from './app/platform.js';
import { createStore } from './app/store.js';
import { createTabCoordinator } from './app/tabCoordinator.js';
import { DbClient } from './db/client.js';
import { Repository } from './db/repository.js';

const store = createStore(createInitialState({ isIOS: detectIOS() }));
const state = store.getState();

let core = null;
let session = null;
let market = null;
let view = null;
let actions = null;
let maintenance = null;

const TEST_HOOKS_ENABLED = Boolean(import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === '1');

if (typeof window !== 'undefined' && TEST_HOOKS_ENABLED) {
  // فقط در توسعه یا build تستی؛ build تولیدی این بلوک را حذف می‌کند.
  window.__bourseTest = {
    get state() {
      return state;
    },
  };
}

let coordinator = null;
let started = false;
let activationSeq = 0;
let currentDeps = {};

function showTabGate(snapshot) {
  if (typeof document === 'undefined') return;
  const gate = document.getElementById('tab-gate');
  if (!gate) return;
  const canTakeover = snapshot.role === 'follower';
  const primaryLabel = snapshot.leaderPresent ? 'استفاده در این تب' : 'ادامه';
  const description = snapshot.leaderPresent
    ? 'برای جلوگیری از تداخل داده‌ها، فقط یک تب می‌تواند داده‌ها را تغییر دهد. با دکمهٔ زیر کنترل برنامه را به این تب منتقل کنید.'
    : 'تب قبلی بسته شد. برای ادامهٔ کار در این تب، دکمهٔ «ادامه» را بزنید.';
  gate.innerHTML = `<div class="tab-gate-card" role="dialog" aria-modal="true" aria-labelledby="tab-gate-title">
    <h2 id="tab-gate-title">برنامه در تب دیگری باز است</h2>
    <p>${description}</p>
    <p class="tab-gate-hint" role="status"></p>
    <div class="tab-gate-actions">
      ${canTakeover ? `<button type="button" class="btn btn-primary" data-tab-action="takeover">${primaryLabel}</button>` : ''}
      <button type="button" class="btn btn-ghost" data-tab-action="close-tab">بستن</button>
    </div>
  </div>`;
  gate.hidden = false;
  const appRoot = document.getElementById('app');
  if (appRoot && 'inert' in appRoot) appRoot.inert = true;
  const takeoverButton = /** @type {HTMLElement|null} */ (gate.querySelector('[data-tab-action="takeover"]'));
  if (takeoverButton) {
    takeoverButton.onclick = () => {
      void coordinator?.requestTakeover?.();
    };
  }
  const closeButton = /** @type {HTMLElement|null} */ (gate.querySelector('[data-tab-action="close-tab"]'));
  if (closeButton) {
    closeButton.onclick = () => {
      window.close();
      setTimeout(() => {
        if (!window.closed) {
          const hint = gate.querySelector('.tab-gate-hint');
          if (hint) {
            hint.textContent = 'مرورگر اجازهٔ بستن خودکار تب را نداد؛ لطفاً این تب را دستی ببندید.';
          }
        }
      }, 150);
    };
  }
}

function hideTabGate() {
  if (typeof document === 'undefined') return;
  const gate = document.getElementById('tab-gate');
  if (gate) {
    gate.hidden = true;
    gate.innerHTML = '';
  }
  const appRoot = document.getElementById('app');
  if (appRoot && 'inert' in appRoot) appRoot.inert = false;
}

function deactivateAsFollower() {
  if (state.timer) {
    clearInterval(state.timer);
  }
  let worker = null;
  try {
    worker = state.queueBackfillWorker;
    if (worker) worker.terminate();
  } catch {
    // ignore worker termination errors
  }
  const db = state.db;
  store.setState({
    timer: null,
    ready: false,
    marketLoading: false,
    queueBackfillWorker: null,
    queueBackfill: null,
    db: null,
    repo: null,
  });
  if (db) {
    Promise.resolve()
      .then(() => db.close())
      .catch(() => {});
  }
}

async function initializeApp(deps) {
  const seq = ++activationSeq;
  const db = deps.createDbClient ? deps.createDbClient() : new DbClient();
  const storageOverride =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('storage') : null;
  const info = await db.init(wasmUrl, {
    storage: storageOverride === 'indexeddb' ? 'indexeddb' : 'auto',
  });
  if (seq !== activationSeq || coordinator?.getState?.().role !== 'leader') {
    await Promise.resolve(db.close?.()).catch(() => {});
    return;
  }
  const repo = deps.createRepository ? deps.createRepository(db) : new Repository(db);
  store.setState({
    db,
    repo,
    storage: info.storage,
    sqliteVersion: info.sqliteVersion,
  });
  await repo.initializeDefaults();
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    // Storage persistence is best-effort.
  }
  store.setState({ now: new Date(), offline: !core.isOnline() });
  store.mutate((draft) => {
    draft.ui.modal = null;
    draft.ui.sheet = null;
    draft.radarDraft = null;
  });
  await session.loadLocalState();
  if (seq !== activationSeq || coordinator?.getState?.().role !== 'leader') return;
  store.setState({ ready: true });
  view.renderShell();
  view.renderAll();
  store.setState({ marketStatus: core.fallbackLocalStatus(state.now) });
  view.startTimers();
  void maintenance.runCacheRetention();
  if (core.isOnline()) {
    void market.refreshMarket({ manual: false, reason: 'boot' });
  } else {
    view.renderHeader();
    if (state.view === 'daily' || state.view === 'radar') view.renderCurrentView();
  }
}

function handleRoleChange(snapshot, _previous, reason) {
  store.setState({ tabRole: snapshot.role, tabLeaderPresent: snapshot.leaderPresent });
  if (!started) return;
  if (snapshot.role === 'leader') {
    hideTabGate();
    void (async () => {
      try {
        await initializeApp(currentDeps);
      } catch (error) {
        console.error(error);
        store.setState({ fatalError: core.storageErrorMessage(error) });
        view.renderFatalError();
      }
    })();
  } else {
    activationSeq += 1;
    deactivateAsFollower();
    showTabGate(snapshot);
    if (reason === 'takeover') {
      view.showToast('کنترل برنامه به تب دیگری منتقل شد.', 'info');
    }
  }
}

/**
 * نقطهٔ شروع برنامه (composition root). وابستگی‌های قابل تزریق:
 * `createDbClient`، `createRepository`، `api`، `isOnline` و `coordinator`.
 * DOM/platform globals (window/document/navigator) در لایهٔ مرورگر استفاده می‌شوند و تزریق نمی‌شوند.
 * @param {{
 *   createDbClient?: () => { init: Function, close?: Function },
 *   createRepository?: (db: any) => any,
 *   api?: any,
 *   isOnline?: () => boolean,
 *   coordinator?: any,
 * }} [deps]
 */
export async function startApp(deps = {}) {
  currentDeps = deps;
  const services = createAppServices({
    store,
    api: deps.api || defaultApi,
    isOnline: deps.isOnline,
  });
  core = services.core;
  session = services.session;
  market = services.market;
  view = services.view;
  actions = services.actions;
  maintenance = services.maintenance;
  installErrorHandlers({ store, state, showToast: view.showToast });
  actions.bindEvents();
  coordinator =
    deps.coordinator ||
    createTabCoordinator({
      onRoleChange: handleRoleChange,
      onWarning: (message) => view.showToast(message, 'info'),
    });
  let initial;
  try {
    initial = await coordinator.start();
  } catch {
    initial = { role: 'leader', leaderPresent: true };
  }
  store.setState({ tabRole: initial.role, tabLeaderPresent: initial.leaderPresent });
  started = true;
  if (initial.role !== 'leader') {
    showTabGate(initial);
    return;
  }
  hideTabGate();
  try {
    await initializeApp(deps);
  } catch (error) {
    console.error(error);
    store.setState({ fatalError: core.storageErrorMessage(error) });
    view.renderFatalError();
  }
}
