import wasmUrl from 'wa-sqlite/dist/wa-sqlite-async.wasm?url';
import { api } from './api.js';
import { createAppServices } from './app/container.js';
import { createInitialState } from './app/initialState.js';
import { installErrorHandlers } from './app/errorReporting.js';
import { createStore } from './app/store.js';
import { DbClient } from './db/client.js';
import { Repository } from './db/repository.js';

const store = createStore(createInitialState());
const state = store.getState();
const services = createAppServices({ store, api });
const { core, session, market, view, actions } = services;
installErrorHandlers({ state, showToast: view.showToast });

const TEST_HOOKS_ENABLED = Boolean(import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === '1');

if (typeof window !== 'undefined' && TEST_HOOKS_ENABLED) {
  // فقط در توسعه یا build تستی؛ build تولیدی این بلوک را حذف می‌کند.
  window.__bourseTest = {
    get state() {
      return state;
    },
  };
}

/**
 * نقطهٔ شروع برنامه (composition root). وابستگی‌های پلتفرم برای تست قابل تزریق‌اند.
 * @param {{
 *   createDbClient?: () => { init: Function },
 *   createRepository?: (db: any) => any,
 * }} [deps]
 */
export async function startApp(deps = {}) {
  actions.bindEvents();
  try {
    const db = deps.createDbClient ? deps.createDbClient() : new DbClient();
    const storageOverride = new URLSearchParams(window.location.search).get('storage');
    const info = await db.init(wasmUrl, {
      storage: storageOverride === 'indexeddb' ? 'indexeddb' : 'auto',
    });
    state.db = db;
    state.repo = deps.createRepository ? deps.createRepository(db) : new Repository(db);
    state.storage = info.storage;
    state.sqliteVersion = info.sqliteVersion;
    await state.repo.initializeDefaults();
    try {
      if (navigator.storage?.persist) await navigator.storage.persist();
    } catch {
      // Storage persistence is best-effort.
    }
    state.now = new Date();
    state.offline = !core.isOnline();
    await session.loadLocalState();
    state.ready = true;
    view.renderShell();
    view.renderAll();
    state.marketStatus = core.fallbackLocalStatus(state.now);
    view.startTimers();

    if (core.isOnline()) {
      void market.refreshMarket({ manual: false, reason: 'boot' });
    } else {
      view.renderHeader();
      if (state.view === 'daily' || state.view === 'radar') view.renderCurrentView();
    }
  } catch (error) {
    console.error(error);
    state.fatalError = core.storageErrorMessage(error);
    view.renderFatalError();
  }
}
