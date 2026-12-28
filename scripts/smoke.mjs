import { chromium } from 'playwright-core';

const url = process.env.APP_URL || 'http://localhost:4173/';
const executablePath =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const viewport = {
  width: Number(process.env.VIEW_WIDTH || 390),
  height: Number(process.env.VIEW_HEIGHT || 844),
};

const browser = await chromium.launch({ executablePath, headless: true });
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
