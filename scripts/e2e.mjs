import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFixtureState, resolveApiResponse } from '../tests/e2e/fixtureServer.js';
import * as fixtures from '../tests/e2e/fixtures/index.js';

const DEFAULT_NOW = '2026-12-23T06:30:00.000Z';
const screenshotDir = join(process.cwd(), 'test-results');
const scenarioDir = join(process.cwd(), 'tests', 'e2e', 'scenarios');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function runNode(args, env) {
  const result = spawnSync(process.execPath, args, { cwd: process.cwd(), env, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`Command failed: node ${args.join(' ')} (exit ${result.status})`);
  }
}

function buildTestBundle() {
  const env = { ...process.env, VITE_E2E_HOOKS: '1' };
  runNode([join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], env);
  runNode([join('scripts', 'generate-sw.mjs')], env);
}

function chromeCandidates() {
  if (process.platform === 'win32') {
    const roots = [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
    ].filter(Boolean);
    return roots.map((root) => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
}

function resolveChromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return chromeCandidates().find((candidate) => existsSync(candidate)) || null;
}

async function launchBrowser() {
  const executablePath = resolveChromePath();
  const args = ['--no-sandbox', '--disable-dev-shm-usage'];
  if (executablePath) return chromium.launch({ executablePath, headless: true, args });
  try {
    return await chromium.launch({ channel: 'chrome', headless: true, args });
  } catch {
    throw new Error('Chrome not found. Install Google Chrome or set CHROME_PATH to the browser executable.');
  }
}

function clockInit({ fixedNow }) {
  const RealDate = Date;
  const realStart = RealDate.now();
  const now = () => fixedNow + (RealDate.now() - realStart);
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(now());
      else super(...args);
    }
    static now() {
      return now();
    }
  }
  MockDate.parse = RealDate.parse;
  MockDate.UTC = RealDate.UTC;
  window.Date = MockDate;
}

async function loadScenarios() {
  const files = readdirSync(scenarioDir)
    .filter((file) => file.endsWith('.mjs'))
    .sort();
  const scenarios = [];
  for (const file of files) {
    const module = await import(pathToFileURL(join(scenarioDir, file)).href);
    if (module.default && typeof module.default.run === 'function') scenarios.push(module.default);
  }
  const filter = process.env.SCENARIO;
  return filter ? scenarios.filter((scenario) => scenario.name.includes(filter)) : scenarios;
}

function createHelpers({ page, context, state, baseURL, pass }) {
  const assert = (condition, message) => {
    if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
  };

  const gotoApp = () => page.goto(baseURL, { waitUntil: 'domcontentloaded' });

  const waitIdleOn = async (
    targetPage,
    { requireDerived = false, requireCatalog = true, minSectors = 3, minVolume = 15, timeout = 60000 } = {},
  ) => {
    await targetPage.waitForFunction(
      ({
        requireDerived: needDerived,
        requireCatalog: needCatalog,
        minSectors: sectors,
        minVolume: volume,
      }) => {
        const s = window.__bourseTest?.state;
        if (!s?.ready || s.stocks.length === 0) return false;
        const idle =
          !s.marketLoading &&
          !s.jobs.market &&
          !s.jobs.watchlist &&
          !s.jobs.sectors &&
          !s.jobs.volumes &&
          (!needCatalog || !s.jobs.catalog) &&
          !s.volumeBuild.running &&
          !s.sectorRefresh.running &&
          !s.watchlistJob.running &&
          !s.queueBackfill?.running;
        if (!idle) return false;
        if (needDerived && (s.sectorCache.size < sectors || s.volumeMap.size < volume)) return false;
        if (needCatalog && !s.catalogMeta?.scannedAt) return false;
        return true;
      },
      { requireDerived, requireCatalog, minSectors, minVolume },
      { timeout, polling: 100 },
    );
  };

  const waitIdle = (options = {}) => waitIdleOn(page, options);

  const waitWatchlistIdle = async (insCode, timeout = 30000) => {
    await page.waitForFunction(
      (targetInsCode) => {
        const s = window.__bourseTest?.state;
        if (!s || s.jobs.watchlist || s.watchlistJob?.running) return false;
        return Boolean(s.instrumentInfo.get(targetInsCode) && s.flowCache.get(targetInsCode));
      },
      insCode,
      { timeout, polling: 100 },
    );
  };

  const nav = async (view) => {
    await page.click(`#bottom-nav [data-nav="${view}"]`);
    await page.waitForTimeout(120);
  };

  const reload = () => page.reload({ waitUntil: 'domcontentloaded' });

  const screenshot = async (name, options = {}) => {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, `e2e-${name}.png`), ...options });
  };

  const closeModal = async () => {
    await page.click('#modal-root .modal-head [data-action="close-modal"]');
    await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  };

  const closeSheet = async () => {
    await page.click('#sheet-root .sheet-head [data-action="close-sheet"]');
    await page.waitForSelector('#sheet-root .sheet', { state: 'detached' });
  };

  return {
    page,
    context,
    state,
    baseURL,
    appUrl: baseURL,
    fixtures,
    assert,
    pass,
    gotoApp,
    waitIdle,
    waitIdleOn,
    waitWatchlistIdle,
    nav,
    reload,
    screenshot,
    closeModal,
    closeSheet,
  };
}

async function runScenario(browser, scenario, baseURL) {
  const passed = [];
  const context = await browser.newContext({
    viewport: scenario.viewport || { width: 390, height: 844 },
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    serviceWorkers: 'allow',
    acceptDownloads: true,
  });
  const state = createFixtureState(scenario.state || {});
  await context.addInitScript(clockInit, { fixedNow: new Date(scenario.now || DEFAULT_NOW).getTime() });

  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith('https://cdn.tsetmc.com/api/')) {
      const metrics = state.metrics;
      metrics.total += 1;
      metrics.paths.push(url);
      metrics.active += 1;
      metrics.maxActive = Math.max(metrics.maxActive, metrics.active);
      try {
        if (state.latencyMs > 0) await sleep(state.latencyMs);
        if (state.fail429Once && !state.used429) {
          state.used429 = true;
          metrics.byStatus[429] = (metrics.byStatus[429] || 0) + 1;
          await route.fulfill({
            status: 429,
            contentType: 'application/json; charset=utf-8',
            body: '{"error":"rate limited"}',
          });
          return;
        }
        const response = resolveApiResponse(state, url);
        metrics.byStatus[response.status] = (metrics.byStatus[response.status] || 0) + 1;
        await route.fulfill({
          status: response.status,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(response.body),
        });
      } finally {
        metrics.active -= 1;
      }
      return;
    }
    if (url.startsWith(baseURL) || url.startsWith('blob:') || url.startsWith('data:')) {
      await route.continue();
      return;
    }
    await route.abort();
  });

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  const ctx = createHelpers({
    page,
    context,
    state,
    baseURL,
    pass: (name, detail = '') => {
      passed.push(name);
      console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
    },
  });

  let failure = null;
  try {
    await Promise.race([
      scenario.run(ctx),
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Scenario timed out after ${scenario.timeoutMs || 180000}ms`)),
          scenario.timeoutMs || 180000,
        );
        timer.unref?.();
      }),
    ]);
    if (pageErrors.length > 0 && !scenario.ignorePageErrors) {
      throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
    }
  } catch (error) {
    failure = error;
    try {
      await page.screenshot({
        path: join(screenshotDir, `e2e-failure-${scenario.name}.png`),
        fullPage: true,
      });
    } catch {
      // ignore
    }
    try {
      const summary = await page.evaluate(() => {
        const s = window.__bourseTest?.state;
        if (!s) return { state: null, body: document.body?.innerText?.slice(0, 600) };
        return {
          ready: s.ready,
          view: s.view,
          stocks: s.stocks.length,
          watchlist: s.watchlist.length,
          jobs: Object.fromEntries(Object.entries(s.jobs).map(([key, value]) => [key, Boolean(value)])),
          modal: s.ui?.modal?.type ?? null,
          sheet: s.ui?.sheet ?? null,
          marketError: s.marketError,
          derivedErrors: s.derivedErrors,
          fatalError: s.fatalError,
        };
      });
      console.error('  State at failure:', JSON.stringify(summary));
    } catch {
      // ignore
    }
  } finally {
    try {
      await context.close();
    } catch {
      // ignore
    }
  }
  return { scenario: scenario.name, passed, failure, consoleErrors, pageErrors };
}

let previewServer = null;
let browser = null;
let exitCode = 0;

try {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    console.log('Building test bundle (VITE_E2E_HOOKS=1)...');
    buildTestBundle();
  }
  mkdirSync(screenshotDir, { recursive: true });
  const port = Number(process.env.E2E_PORT) || (await findFreePort());
  previewServer = await preview({
    logLevel: 'silent',
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  const baseURL = previewServer.resolvedUrls?.local?.[0] || `http://127.0.0.1:${port}/`;
  console.log(`Preview running at ${baseURL}`);
  browser = await launchBrowser();
  const scenarios = await loadScenarios();
  if (scenarios.length === 0) throw new Error('No E2E scenarios found (check SCENARIO filter).');
  const results = [];
  for (const scenario of scenarios) {
    console.log(`\nScenario: ${scenario.name}`);
    const result = await runScenario(browser, scenario, baseURL);
    results.push(result);
    if (result.failure) {
      console.error(`FAIL  ${scenario.name}: ${result.failure.message}`);
      exitCode = 1;
    } else {
      console.log(`OK    ${scenario.name} (${result.passed.length} checks)`);
    }
    if (result.consoleErrors.length) {
      console.log(`  console errors captured: ${result.consoleErrors.length}`);
    }
  }
  console.log('\n=== E2E summary ===');
  for (const result of results) {
    console.log(`${result.failure ? 'FAIL' : 'PASS'}  ${result.scenario} (${result.passed.length} checks)`);
  }
  if (exitCode !== 0) console.error('\nE2E FAILED');
  else console.log('\nALL E2E SCENARIOS PASSED');
} catch (error) {
  console.error('E2E runner error:', error.message);
  exitCode = 1;
} finally {
  if (browser) {
    try {
      await browser.close();
    } catch {
      // ignore
    }
  }
  if (previewServer) {
    try {
      if (typeof previewServer.close === 'function') await previewServer.close();
    } catch {
      // ignore
    }
    try {
      previewServer.httpServer?.close();
    } catch {
      // ignore
    }
  }
}
process.exit(exitCode);
