import { createApiClient } from '../../src/api.js';
import { createAppServices } from '../../src/app/container.js';
import { createInitialState } from '../../src/app/initialState.js';
import { createStore } from '../../src/app/store.js';
import { Repository } from '../../src/db/repository.js';
import { createFixtureState, resolveApiResponse } from '../e2e/fixtureServer.js';
import { createDomEnvironment } from './domStubs.js';
import { NodeSqliteAdapter } from './sqliteTestAdapter.js';

let domEnv = null;

/**
 * Install fake DOM globals. Reuses the current environment when called with no options.
 * Pass `elements`/`force` to replace it (used by action-handler unit tests).
 * @param {Parameters<typeof createDomEnvironment>[0] & {force?: boolean}} [options]
 */
export function installDomStubs(options = {}) {
  const { force = false, ...envOptions } = options;
  const hasOptions = force || Object.keys(envOptions).length > 0;
  if (domEnv && !hasOptions) return domEnv;
  if (domEnv) {
    domEnv.restore();
    domEnv = null;
  }
  domEnv = createDomEnvironment(envOptions);
  domEnv.install();
  return domEnv;
}

export function getDomStubs() {
  return domEnv;
}

export function resetDomStubs() {
  if (domEnv) {
    domEnv.restore();
    domEnv = null;
  }
}

/**
 * @param {ReturnType<typeof createFixtureState>} server
 * @param {{override?: (url: string) => {status: number, body: any} | null, calls?: string[], failIndex?: () => boolean}} [options]
 */
export function createFixtureClient(server, options = {}) {
  const calls = options.calls || [];
  const client = createApiClient({
    config: { BASE_URL: 'https://fixture.test/api', MAX_RETRIES: 0, RETRY_BASE_DELAY_MS: 1 },
    fetchImpl: async (url) => {
      calls.push(url);
      if (options.failIndex && url.includes('/Index/GetIndexB2History/') && options.failIndex()) {
        return { ok: false, status: 500, text: async () => '{"error":"down"}' };
      }
      const override = options.override?.(url);
      const response = override || resolveApiResponse(server, url);
      return {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        text: async () => JSON.stringify(response.body),
      };
    },
    sleep: async () => {},
    now: () => Date.now(),
  });
  return { client, calls };
}

export async function createHarness({
  server: serverOverrides = {},
  now = new Date('2026-12-23T06:30:00.000Z'),
  isOnline = () => true,
  createWorker,
  apiOptions = {},
  overrides = {},
} = {}) {
  installDomStubs();
  const db = new NodeSqliteAdapter();
  await db.init();
  const repo = new Repository(db);
  await repo.initializeDefaults();
  const store = createStore(createInitialState());
  const state = store.getState();
  state.db = db;
  state.repo = repo;
  state.now = now instanceof Date ? now : new Date(now);
  state.ready = false;
  state.view = 'conditions';
  const server = createFixtureState(serverOverrides);
  const { client, calls } = createFixtureClient(server, apiOptions);
  const api = Object.assign({}, client, overrides);
  const services = createAppServices({ store, api, createWorker, isOnline });
  return { store, state, db, repo, server, api, calls, services };
}

export function makeFakeWorkerFactory() {
  const workers = [];
  class FakeWorker {
    constructor() {
      this.sent = [];
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      workers.push(this);
    }
    postMessage(message) {
      this.sent.push(message);
    }
    emit(message) {
      this.onmessage?.({ data: message });
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { workers, factory: () => new FakeWorker() };
}
