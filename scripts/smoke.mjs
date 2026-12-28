import { chromium } from 'playwright-core';
import { CHROME_NOT_FOUND_ERROR, resolveChromePath } from './chrome-path.mjs';

const url = process.env.APP_URL || 'http://localhost:4173/';
const viewport = {
  width: Number(process.env.VIEW_WIDTH || 390),
  height: Number(process.env.VIEW_HEIGHT || 844),
};

async function launchBrowser() {
  const executablePath = resolveChromePath();
  if (executablePath) {
    try {
      return await chromium.launch({ executablePath, headless: true });
    } catch {
      // fall through to channel fallback below
    }
  }
  try {
    return await chromium.launch({ channel: 'chrome', headless: true });
  } catch {
    throw new Error(CHROME_NOT_FOUND_ERROR);
  }
}

let browser;
try {
  browser = await launchBrowser();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const context = await browser.newContext({ viewport, locale: 'fa-IR', timezoneId: 'Asia/Tehran' });
const page = await context.newPage();
const logs = [];
page.on('console', (message) => {
  if (['error', 'warning'].includes(message.type())) logs.push(`[${message.type()}] ${message.text()}`);
});
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));
page.on('requestfailed', (request) => {
  const failure = request.failure();
  if (failure?.errorText !== 'net::ERR_ABORTED')
    logs.push(`[requestfailed] ${request.url()} :: ${failure?.errorText}`);
});

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page
  .waitForFunction(() => window.__bourseTest?.state?.ready === true, null, { timeout: 30000 })
  .catch(() => {});
await page.waitForTimeout(Number(process.env.WAIT_MS || 9000));

const summary = await page.evaluate(() => {
  const state = window.__bourseTest?.state;
  if (!state) return { missing: true, body: document.body.innerText.slice(0, 500) };
  const nav = [...document.querySelectorAll('[data-nav]')].map((el) => el.textContent.trim());
  return {
    ready: state.ready,
    storage: state.storage,
    sqliteVersion: state.sqliteVersion,
    view: state.view,
    stocks: state.stocks.length,
    watchlist: state.watchlist.length,
    reportCounts: state.report?.counts ?? null,
    marketIndex: state.marketIndex,
    snapshotFetchedAt: state.snapshotFetchedAt,
    marketError: state.marketError,
    derivedErrors: state.derivedErrors,
    volumeMapSize: state.volumeMap.size,
    sectorCacheSize: state.sectorCache.size,
    jobs: {
      market: !!state.jobs.market,
      watchlist: !!state.jobs.watchlist,
      sectors: !!state.jobs.sectors,
      volumes: !!state.jobs.volumes,
    },
    nav,
    bodyWidth: document.body.scrollWidth,
    docWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    text: document.querySelector('#view-root')?.innerText.slice(0, 1200),
  };
});

console.log(JSON.stringify({ summary, logs }, null, 2));
await page.screenshot({ path: process.env.SCREENSHOT || 'test-results/smoke-daily.png', fullPage: false });
await browser.close();
