import { chromium } from 'playwright-core';
import { rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const url = process.env.APP_URL || 'http://localhost:4173/';
const screenshotDir = join(process.cwd(), 'test-results');
const userDataDir = join(screenshotDir, 'e2e-profile');
const executablePath =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
rmSync(userDataDir, { recursive: true, force: true });
mkdirSync(screenshotDir, { recursive: true });

const results = [];
function pass(name, detail = '') {
  results.push(name);
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

const context = await chromium.launchPersistentContext(userDataDir, {
  executablePath,
  headless: true,
  viewport: { width: 390, height: 844 },
  locale: 'fa-IR',
  timezoneId: 'Asia/Tehran',
});
const page = context.pages()[0] || (await context.newPage());
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

async function waitIdle({ requireDerived = false, timeout = 90000 } = {}) {
  await page.waitForFunction(
    ({ requireDerived: needDerived }) => {
      const s = window.__bourseTest?.state;
      if (!s?.ready || s.stocks.length === 0) return false;
      const idle =
        !s.marketLoading &&
        !s.jobs.market &&
        !s.jobs.watchlist &&
        !s.jobs.sectors &&
        !s.jobs.volumes &&
        !s.jobs.catalog &&
        !s.volumeBuild.running &&
        !s.sectorRefresh.running &&
        !s.watchlistJob.running;
      if (!idle) return false;
      if (needDerived && (s.sectorCache.size < 30 || s.volumeMap.size < 100)) return false;
      return true;
    },
    { requireDerived },
    { timeout, polling: 250 },
  );
}

async function waitWatchlistIdle(insCode, timeout = 60000) {
  await page.waitForFunction(
    (targetInsCode) => {
      const s = window.__bourseTest?.state;
      if (!s || s.jobs.watchlist || s.watchlistJob?.running) return false;
      const info = s.instrumentInfo.get(targetInsCode);
      const flow = s.flowCache.get(targetInsCode);
      return Boolean(info && flow);
    },
    insCode,
    { timeout, polling: 250 },
  );
}

async function nav(view) {
  await page.click(`#bottom-nav [data-nav="${view}"]`);
  await page.waitForTimeout(120);
}

async function assertNoOverflow(label, width = 390) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    dims.scrollWidth <= width + 1 && dims.bodyWidth <= width + 1,
    `${label} horizontal overflow: ${JSON.stringify(dims)}`,
  );
}

async function openModal() {
  await page.waitForSelector('#modal-root .modal');
}

async function closeModal() {
  await page.click('#modal-root .modal-head [data-action="close-modal"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
}

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitIdle({ requireDerived: true });
  const boot = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      storage: s.storage,
      sqliteVersion: s.sqliteVersion,
      stocks: s.stocks.length,
      sectors: s.sectorCache.size,
      volumeMap: s.volumeMap.size,
      tradeDate: s.marketIndex?.tradeDate,
      snapshotFetchedAt: s.snapshotFetchedAt,
    };
  });
  assert(boot.stocks > 500, `expected ordinary stocks snapshot, got ${boot.stocks}`);
  assert(['opfs', 'indexeddb'].includes(boot.storage), `unexpected storage ${boot.storage}`);
  assert(boot.sectors >= 30 && boot.volumeMap > 100, 'derived data did not finish');
  pass('بوت برنامه و SQLite WASM', JSON.stringify(boot));

  const haltedCoverage = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const pick = (insID) => {
      const stock = s.radarBase.find((item) => item.insID === insID);
      return stock
        ? {
            symbol: stock.symbol,
            halted: Boolean(stock.halted),
            yVal: stock.yVal,
            board: stock.board,
            pe: stock.pe,
            sectorPE: stock.sectorPE,
            changePct: stock.changePct,
            volumeAvg: stock.volumeAvg,
            volumeAvgDays: stock.volumeAvgDays,
            volumeSurgePct: stock.volumeSurgePct,
          }
        : null;
    };
    return {
      kavan: pick('IRO1KVAN0001'),
      vafirouzeh: pick('IRO1VFRZ0001'),
      koori: pick('IRO7ROOI0001'),
      haltedCount: s.radarBase.filter((item) => item.halted).length,
      catalogVersion: s.catalogMeta?.version || null,
    };
  });
  assert(
    haltedCoverage.kavan && haltedCoverage.vafirouzeh && haltedCoverage.koori,
    `halted/base symbols missing: ${JSON.stringify(haltedCoverage)}`,
  );
  assert(
    haltedCoverage.koori.yVal === 309,
    `base market symbol yVal mismatch: ${JSON.stringify(haltedCoverage.koori)}`,
  );
  assert(
    haltedCoverage.catalogVersion >= 2,
    `catalog version not refreshed: ${JSON.stringify(haltedCoverage)}`,
  );
  assert(
    haltedCoverage.kavan.pe > 0 && haltedCoverage.vafirouzeh.pe > 0,
    `halted P/E missing: ${JSON.stringify(haltedCoverage)}`,
  );
  assert(
    haltedCoverage.koori.pe === null,
    `koori has no EPS and P/E must stay null: ${JSON.stringify(haltedCoverage.koori)}`,
  );
  // نمادهای متوقف باید میانگین حجم ۲۰ روزه از تاریخچهٔ کاتالوگ داشته باشند؛ نماد کاوان ممکن است در روز معاملاتی فعال شده باشد.
  for (const item of [haltedCoverage.kavan, haltedCoverage.vafirouzeh, haltedCoverage.koori]) {
    if (item.halted) {
      assert(item.volumeAvgDays >= 20, `halted 20-day average volume missing: ${JSON.stringify(item)}`);
    }
  }
  pass('پوشش نمادهای بازار پایه و متوقف + P/E و میانگین ۲۰ روزه', JSON.stringify(haltedCoverage));
  await assertNoOverflow('درباره صفحه اولیه', 390);

  const swInfo = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.ready;
    return {
      active: Boolean(reg.active),
      controller: Boolean(navigator.serviceWorker.controller),
      caches: await caches.keys(),
    };
  });
  assert(swInfo?.active, 'service worker not active');
  assert(
    swInfo.caches.some((name) => name.startsWith('bourse-pwa-')),
    'precache bucket missing',
  );
  pass('ثبت Service Worker و کش پوسته', JSON.stringify(swInfo));

  const corsStatus = await page.evaluate(async () => {
    const response = await fetch('https://cdn.tsetmc.com/api/StaticData/GetTime');
    return { status: response.status, text: (await response.text()).slice(0, 50) };
  });
  assert(corsStatus.status === 200, `CORS direct fetch status ${corsStatus.status}`);
  pass('تست مستقیم CORS از مرورگر', JSON.stringify(corsStatus));

  // ---------- Management: add stock ----------
  await nav('manage');
  await page.waitForSelector('.page-heading h2');
  await page.click('.empty-state [data-action="add-stock"]');
  await openModal();
  await page.fill('#stock-symbol', 'فرآور');
  await page.waitForSelector('#symbol-suggestions .suggestion-item');
  await page.click('#symbol-suggestions [data-action="pick-symbol"][data-symbol="فرآور"]');
  assert((await page.inputValue('#stock-symbol')) === 'فرآور', 'symbol pick failed');

  const stockInfo = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const stock = s.stocksBySymbol.get('فرآور');
    return {
      insCode: stock.insCode,
      price: stock.priceLast > 0 ? stock.priceLast : stock.priceClose,
      pe: stock.pe,
      sectorPe: s.sectorCache.get(String(stock.sectorCode))?.sector_pe,
    };
  });
  const buyTarget = Math.round(stockInfo.price * 0.96);
  const saleTarget = Math.round(stockInfo.price * 1.08);
  await page.fill('#stock-buy', String(buyTarget));
  await page.fill('#stock-sale', String(saleTarget));
  await page.fill('#stock-note', 'یادداشت آزمایشی برای فرآور');
  await page.check('#pe-enabled');
  await page.selectOption('#pe-dir', 'expensive');
  await page.fill('#pe-pct', '1000');
  await page.screenshot({ path: join(screenshotDir, 'e2e-add-form.png') });
  await page.click('#stock-form button[type="submit"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  await page.waitForFunction(() => window.__bourseTest?.state.watchlist.length === 1);
  await waitWatchlistIdle(stockInfo.insCode);

  const manage = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      headers: [...document.querySelectorAll('.manage-table thead th')].map((el) => el.textContent.trim()),
      cells: [...document.querySelectorAll('.manage-table tbody tr:first-child td')].map((el) =>
        el.textContent.trim(),
      ),
      row: s.watchlist[0],
    };
  });
  assert(
    JSON.stringify(manage.headers) ===
      JSON.stringify(['نماد', 'قیمت هدف خرید', 'قیمت هدف فروش', 'توضیحات', 'عملیات']),
    `manage headers mismatch: ${manage.headers}`,
  );
  assert(manage.cells.length === 5, 'manage row must have exactly 5 cells');
  assert(
    manage.row.symbol === 'فرآور' &&
      manage.row.pe_cond_dir === 'expensive' &&
      manage.row.pe_cond_pct === 1000,
    'saved watchlist row mismatch',
  );
  pass('افزودن سهم و جدول مدیریت با ستون‌های دقیق', JSON.stringify(manage.headers));

  // ---------- Daily report ----------
  await nav('daily');
  await page.waitForSelector('.stock-card');
  const daily = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      counts: s.report.counts,
      alerts: s.report.alerts.map((a) => ({
        id: a.id,
        symbol: a.symbol,
        severity: a.severity,
        badge: a.badge,
      })),
      cards: document.querySelectorAll('.stock-card').length,
      tiles: document.querySelectorAll('.summary-grid .summary-tile').length,
      alertCards: document.querySelectorAll('.alert-card').length,
      text: document.querySelector('.stock-card').innerText,
      reportText: document.querySelector('#view-root').innerText,
    };
  });
  assert(daily.cards === 1 && daily.tiles === 7, 'daily summary/card count mismatch');
  assert(daily.counts.nearSale >= 1, 'near sale alert missing');
  assert(daily.counts.nearBuy >= 1, 'near buy alert missing');
  assert(
    daily.alerts.some((a) => a.id === 'pe_sector_custom' && a.symbol === 'فرآور'),
    'custom P/E alert missing',
  );
  assert(
    daily.text.includes('P/E صنعت') && daily.text.includes('سرانه حقیقی') && daily.text.includes('وضعیت صف'),
    'daily card missing required fields',
  );
  assert(daily.alertCards >= 2, 'alert cards missing');
  await assertNoOverflow('گزارش روزانه ۳۹۰', 390);
  await page.screenshot({ path: join(screenshotDir, 'e2e-daily.png'), fullPage: true });
  pass(
    'گزارش روزانه: خلاصه، هشدارها و کارت سهم',
    JSON.stringify({ counts: daily.counts, alerts: daily.alerts.map((a) => a.id) }),
  );

  const closingFallback = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      liveOpen: Boolean(s.liveOpen),
      officialDate: s.dailySession?.tradeDate ?? null,
      tradeDate: s.marketIndex?.tradeDate ?? null,
      source: s.sessionInfo?.source || null,
      closingInfo: s.sessionInfo?.closingInfo || null,
      text: document.querySelector('#view-root')?.innerText || '',
    };
  });
  if (
    !closingFallback.liveOpen &&
    closingFallback.tradeDate &&
    Number(closingFallback.officialDate) !== Number(closingFallback.tradeDate)
  ) {
    assert(
      closingFallback.closingInfo?.count >= 1,
      `closing-info fallback missing: ${JSON.stringify(closingFallback)}`,
    );
    assert(closingFallback.text.includes('اطلاعات پایانی تک‌نمادها'), 'closing-info notice missing');
    assert(closingFallback.text.includes('فایل رسمی پایان جلسه'), 'official-file notice missing');
  }
  pass(
    'fallback اطلاعات پایانی تک‌نمادها برای واچ‌لیست',
    JSON.stringify({ ...closingFallback, text: undefined }),
  );

  // ---------- Queue history backfill (Worker + SQLite) ----------
  const backfillButtonVisible = await page.evaluate(() => {
    const el = document.querySelector('[data-action="start-queue-backfill"]');
    if (!el) return false;
    el.click();
    return true;
  });
  assert(backfillButtonVisible, 'queue backfill button not visible');
  await page.waitForFunction(
    () => {
      const s = window.__bourseTest?.state;
      return s.queueBackfill?.running && s.queueBackfill.done >= 2;
    },
    null,
    { timeout: 60000, polling: 200 },
  );
  const backfillProgress = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      done: s.queueBackfill?.done,
      total: s.queueBackfill?.total,
      failed: s.queueBackfill?.failed,
      controlText: document.querySelector('[data-queue-history]')?.innerText || '',
    };
  });
  assert(backfillProgress.total >= 10, `backfill total days mismatch: ${JSON.stringify(backfillProgress)}`);
  assert(backfillProgress.controlText.includes('در حال ساخت تاریخچهٔ صف'), 'backfill progress text missing');
  await page.evaluate(() => document.querySelector('[data-action="cancel-queue-backfill"]')?.click());
  await page.waitForFunction(() => !window.__bourseTest?.state.queueBackfill, null, { timeout: 15000 });
  await page.waitForFunction(
    () => {
      const s = window.__bourseTest?.state;
      const row = s.watchlist.find((item) => item.symbol === 'فرآور');
      const cov = row ? s.queueCoverage.get(String(row.ins_code)) : null;
      return Boolean(cov && cov.cached >= 1);
    },
    null,
    { timeout: 15000 },
  );
  const backfillSaved = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const row = s.watchlist.find((item) => item.symbol === 'فرآور');
    return s.queueCoverage.get(String(row.ins_code));
  });
  pass(
    'ساخت اختیاری تاریخچهٔ صف در Worker + ذخیره در SQLite',
    JSON.stringify({ progress: backfillProgress, saved: backfillSaved }),
  );

  // ---------- Persistence reload ----------
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitIdle();
  const persisted = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      watchlist: s.watchlist,
      counts: s.report?.counts,
      storage: s.storage,
      stocks: s.stocks.length,
      alerts: s.report?.alerts.map((a) => a.id) ?? [],
    };
  });
  assert(
    persisted.watchlist.length === 1 && persisted.watchlist[0].symbol === 'فرآور',
    'watchlist not persisted',
  );
  assert(
    persisted.watchlist[0].buy_price === buyTarget && persisted.watchlist[0].sale_price === saleTarget,
    'targets not persisted',
  );
  assert(
    persisted.stocks > 500 && persisted.alerts.includes('pe_sector_custom'),
    'cached data/report missing after reload',
  );
  pass(
    'ماندگاری SQLite پس از بارگذاری مجدد',
    JSON.stringify({ storage: persisted.storage, watchlist: persisted.watchlist.length }),
  );

  // ---------- Conditions ----------
  await nav('conditions');
  await page.waitForSelector('.settings-list');
  const conditions = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const text = document.querySelector('#view-root').innerText;
    return {
      settingsCount: document.querySelectorAll('[data-setting]').length,
      ruleCount: document.querySelectorAll('.rule-card').length,
      switches: document.querySelectorAll('[data-action="toggle-rule"]').length,
      textareas: document.querySelectorAll('#view-root textarea').length,
      hasForbidden: /تلگرام|اکسل|JSON|json|xlsx|ویرایشگر|افزونه/i.test(text),
      nearBuy: s.settings.near_buy_threshold_pct,
      nearSale: s.settings.near_sale_threshold_pct,
      ruleTitles: [...document.querySelectorAll('.rule-card h3')].map((el) => el.textContent.trim()),
    };
  });
  assert(conditions.settingsCount === 11, `expected 11 setting controls, got ${conditions.settingsCount}`);
  assert(conditions.ruleCount === 12 && conditions.switches === 12, 'rule list mismatch');
  assert(conditions.textareas === 0, 'no JSON editor textarea expected');
  assert(!conditions.hasForbidden, 'forbidden telegram/excel/json/plugin content found');
  assert(conditions.nearBuy === 10 && conditions.nearSale === 10, 'default thresholds mismatch');

  // Change buy threshold to 5 and disable the near-buy-above rule.
  await page.fill('[data-setting="near_buy_threshold_pct"]', '5');
  await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
  await page.waitForFunction(() => window.__bourseTest?.state.settings.near_buy_threshold_pct === 5);
  assert(
    (await page.evaluate(() => window.__bourseTest?.state.report.counts.nearBuy)) >= 1,
    'nearBuy should still trigger at 5%',
  );
  await page.click('[data-action="toggle-rule"][data-rule-id="near_buy_above"]');
  await page.waitForFunction(() => window.__bourseTest?.state.toggles.near_buy_above === false);
  await page.waitForFunction(() => window.__bourseTest?.state.report.counts.nearBuy === 0);
  pass('تغییر آستانهٔ خرید و غیرفعال‌کردن قاعده بلافاصله اعمال شد');

  // Invalid input is rejected and reverted.
  await page.fill('[data-setting="near_sale_threshold_pct"]', '999');
  await page.dispatchEvent('[data-setting="near_sale_threshold_pct"]', 'change');
  await page.waitForFunction(() => window.__bourseTest?.state.settings.near_sale_threshold_pct === 10);
  assert(
    (await page.inputValue('[data-setting="near_sale_threshold_pct"]')).includes('۱۰'),
    'invalid setting input was not reverted',
  );
  pass('رد مقدار نامعتبر آستانه');

  // Restore rule, keep threshold 5 to verify persistence after reload later.
  await page.click('[data-action="toggle-rule"][data-rule-id="near_buy_above"]');
  await page.waitForFunction(() => window.__bourseTest?.state.toggles.near_buy_above === true);

  // Diagnostics modal
  await page.click('.diagnostic-card [data-action="open-diagnostics"]');
  await openModal();
  await page.waitForFunction(() => window.__bourseTest?.state.ui.diag?.status === 'done', null, {
    timeout: 30000,
  });
  const diag = await page.evaluate(() => {
    const el = document.querySelector('.diag-result');
    return {
      className: el?.className,
      text: el?.innerText,
      result: window.__bourseTest?.state.ui.diag.result,
    };
  });
  assert(
    diag.className?.includes('diag-success') && diag.result?.ok === true,
    `diagnostics failed: ${JSON.stringify(diag)}`,
  );
  await page.screenshot({ path: join(screenshotDir, 'e2e-diagnostics.png') });
  await closeModal();
  await page.screenshot({ path: join(screenshotDir, 'e2e-conditions.png'), fullPage: true });
  pass('صفحهٔ شرایط و تشخیص اتصال', JSON.stringify({ diag: diag.result?.message }));

  // Reload and verify persisted settings and rule toggle, then restore defaults.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitIdle();
  const afterSettingsReload = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      nearBuy: s.settings.near_buy_threshold_pct,
      nearSale: s.settings.near_sale_threshold_pct,
      toggles: s.toggles,
    };
  });
  assert(afterSettingsReload.nearBuy === 5 && afterSettingsReload.nearSale === 10, 'settings not persisted');
  assert(afterSettingsReload.toggles.near_buy_above === true, 'rule toggle not persisted');
  pass('ماندگاری تنظیمات و کلید قواعد');
  await nav('conditions');
  await page.fill('[data-setting="near_buy_threshold_pct"]', '10');
  await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
  await page.waitForFunction(() => window.__bourseTest?.state.settings.near_buy_threshold_pct === 10);

  // ---------- Radar ----------
  await nav('radar');
  await page.waitForSelector('.radar-card');
  const radarInitial = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const domSymbols = [...document.querySelectorAll('.radar-card .symbol')].map((el) =>
      el.textContent.trim(),
    );
    const expected = s.radarBase
      .map((item) => item.symbol)
      .sort((a, b) => a.localeCompare(b, 'fa'))
      .slice(0, 40);
    return {
      filters: s.radarState.filters,
      sort: s.radarState.sort,
      base: s.radarBase.length,
      cards: domSymbols.length,
      symbols: domSymbols,
      expected,
      chips: document.querySelectorAll('.filter-chip').length,
      summary: document.querySelector('.radar-summary')?.innerText,
    };
  });
  assert(
    radarInitial.filters === null && radarInitial.sort === null,
    'radar must start with no filters/sort',
  );
  assert(radarInitial.base > 500 && radarInitial.cards === 40, 'radar default list mismatch');
  assert(
    JSON.stringify(radarInitial.symbols) === JSON.stringify(radarInitial.expected),
    'radar default order is not alphabetical',
  );
  assert(radarInitial.chips === 0, 'radar should show no active filter chips initially');
  pass('رادار: ورود بدون فیلتر و ترتیب پیش‌فرض الفبایی', `${radarInitial.base} سهم`);

  const firstRadarSymbol = radarInitial.symbols[0];
  await page.click('.radar-card:first-child [data-action="add-from-radar"]');
  await openModal();
  assert((await page.inputValue('#stock-symbol')) === firstRadarSymbol, 'radar add form is not prefilled');
  await closeModal();
  pass('دکمهٔ افزودن رادار فرم پیش‌پرشده باز می‌کند');

  // Apply P/E cheaper filter and sort by P/E gap
  await page.click('.page-heading [data-action="open-radar-filter"]');
  await page.waitForSelector('#radar-filter-form');
  await page.check('#f-pe_gap-enabled');
  await page.selectOption('#f-pe_gap-mode', 'cheaper');
  await page.fill('#f-pe_gap-threshold', '20');
  await page.selectOption('#filter-sort-field', 'peGap');
  const sortDir = await page.inputValue('#filter-sort-dir');
  assert(sortDir === 'asc', `expected default sort direction asc, got ${sortDir}`);
  await page.screenshot({ path: join(screenshotDir, 'e2e-filter-sheet.png') });
  await page.click('#radar-filter-form button[type="submit"]');
  await page.waitForSelector('#radar-filter-form', { state: 'detached' });
  const filteredInfo = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const expectedCount = s.radarBase.filter(
      (stock) => Number.isFinite(stock.peGap) && stock.peGap <= -20 + 1e-9,
    ).length;
    return {
      filters: s.radarState.filters,
      sort: s.radarState.sort,
      expectedCount,
      countText: document.querySelector('.summary-pill-accent')?.innerText ?? '',
      chips: [...document.querySelectorAll('.filter-chip')].map((el) => el.textContent.trim()),
      cardsText: document.querySelector('.radar-card')?.innerText ?? '',
    };
  });
  assert(
    filteredInfo.filters?.pe_gap?.enabled === true && filteredInfo.sort?.field === 'peGap',
    'radar filter not applied',
  );
  assert(
    filteredInfo.expectedCount > 0 && filteredInfo.expectedCount < radarInitial.base,
    'unexpected filtered count',
  );
  assert(filteredInfo.chips.length >= 2, 'active filter chips missing');
  assert(
    filteredInfo.cardsText.includes('P/E سهم') &&
      filteredInfo.cardsText.includes('P/E صنعت') &&
      filteredInfo.cardsText.includes('اختلاف P/E'),
    'radar card missing P/E columns',
  );
  assert(
    filteredInfo.cardsText.includes('میانگین') &&
      filteredInfo.cardsText.includes('جهش حجم') &&
      filteredInfo.cardsText.includes('ارزش معاملات'),
    'radar card missing volume/value columns',
  );
  await page.screenshot({ path: join(screenshotDir, 'e2e-radar-filtered.png'), fullPage: true });
  pass('اعمال فیلتر P/E و مرتب‌سازی رادار', `نتایج: ${filteredInfo.expectedCount}`);

  // Manual refresh must preserve applied filters/sort
  const beforeRefresh = await page.evaluate(() => window.__bourseTest?.state.snapshotFetchedAt);
  const chipsBefore = filteredInfo.chips;
  await page.click('#app-header [data-action="refresh-market"]');
  await page.waitForFunction(
    (before) => {
      const s = window.__bourseTest?.state;
      return (
        s.snapshotFetchedAt &&
        s.snapshotFetchedAt !== before &&
        !s.marketLoading &&
        !s.jobs.market &&
        !s.jobs.watchlist &&
        !s.watchlistJob.running
      );
    },
    beforeRefresh,
    { timeout: 60000, polling: 250 },
  );
  const afterRefresh = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    return {
      filters: s.radarState.filters,
      sort: s.radarState.sort,
      chips: [...document.querySelectorAll('.filter-chip')].map((el) => el.textContent.trim()),
    };
  });
  assert(
    afterRefresh.filters?.pe_gap?.enabled === true && afterRefresh.sort?.field === 'peGap',
    'filters were lost on refresh',
  );
  assert(
    JSON.stringify(afterRefresh.chips) === JSON.stringify(chipsBefore),
    'filter chips changed after refresh',
  );
  pass('حفظ فیلتر و مرتب‌سازی پس از به‌روزرسانی داده');

  await page.click('.active-filters [data-action="reset-radar-filters"]');
  await page.waitForFunction(
    () =>
      window.__bourseTest?.state.radarState.filters === null &&
      window.__bourseTest?.state.radarState.sort === null,
  );
  assert((await page.locator('.filter-chip').count()) === 0, 'filter chips should be cleared');
  assert((await page.locator('.radar-card').count()) === 40, 'radar should return to default 40 cards');
  pass('پاک کردن فیلترهای رادار');

  // ---------- Management exact table + duplicate + delete ----------
  await nav('manage');
  await page.waitForSelector('.manage-table');
  const tableHeaders = await page.$$eval('.manage-table thead th', (els) =>
    els.map((el) => el.textContent.trim()),
  );
  assert(
    JSON.stringify(tableHeaders) ===
      JSON.stringify(['نماد', 'قیمت هدف خرید', 'قیمت هدف فروش', 'توضیحات', 'عملیات']),
    'management headers changed',
  );
  await page.click('.page-heading [data-action="add-stock"]');
  await openModal();
  await page.fill('#stock-symbol', 'فرآور');
  await page.click('#stock-form button[type="submit"]');
  await page.waitForFunction(() => {
    const el = document.getElementById('modal-error');
    return el && !el.hidden && el.textContent.includes('قبلاً');
  });
  pass('جلوگیری از نماد تکراری');
  await closeModal();

  await page.click('.manage-table [data-action="delete-stock"]');
  await openModal();
  await page.click('#modal-root [data-action="confirm-delete"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  await page.waitForFunction(() => window.__bourseTest?.state.watchlist.length === 0);
  assert((await page.locator('.manage-table').count()) === 0, 'empty state should replace table');
  pass('حذف سهم با تأیید');

  // Re-add for offline persistence test (without custom P/E)
  await page.click('.empty-state [data-action="add-stock"]');
  await openModal();
  await page.fill('#stock-symbol', 'فرآور');
  await page.waitForSelector('#symbol-suggestions .suggestion-item');
  await page.click('#symbol-suggestions [data-action="pick-symbol"]');
  await page.fill('#stock-buy', String(buyTarget));
  await page.click('#stock-form button[type="submit"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  await page.waitForFunction(() => window.__bourseTest?.state.watchlist.length === 1);
  await waitWatchlistIdle(stockInfo.insCode);
  pass('افزودن مجدد سهم برای تست آفلاین');

  // ---------- 360px overflow across views ----------
  await page.setViewportSize({ width: 360, height: 780 });
  for (const view of ['daily', 'radar', 'manage', 'conditions']) {
    await nav(view);
    await page.waitForTimeout(150);
    await assertNoOverflow(`نمای ${view} در ۳۶۰ پیکسل`, 360);
  }
  await nav('daily');
  await page.screenshot({ path: join(screenshotDir, 'e2e-daily-360.png'), fullPage: true });
  pass('عدم سرریز افقی در عرض ۳۶۰ پیکسل برای همهٔ نماها');
  await page.setViewportSize({ width: 390, height: 844 });

  // ---------- Offline / PWA ----------
  const swBefore = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return { controller: Boolean(navigator.serviceWorker.controller), active: Boolean(reg.active) };
  });
  if (!swBefore.controller) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitIdle();
  }
  const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  assert(swControlled, 'service worker is not controlling the page');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitIdle({ timeout: 30000 });
  const offline = await page.evaluate(() => {
    const s = window.__bourseTest?.state;
    const text = document.querySelector('#view-root')?.innerText ?? '';
    return {
      ready: s.ready,
      offline: s.offline,
      stocks: s.stocks.length,
      watchlist: s.watchlist.length,
      storage: s.storage,
      hasOfflineNotice: text.includes('آفلاین') && text.includes('دادهٔ آخرین به‌روزرسانی'),
      hasStockCard: Boolean(document.querySelector('.stock-card')),
      sourcePill: document.querySelector('.source-pill')?.innerText ?? '',
    };
  });
  assert(
    offline.ready && offline.offline && offline.stocks > 500 && offline.watchlist === 1,
    `offline boot failed: ${JSON.stringify(offline)}`,
  );
  assert(offline.hasOfflineNotice && offline.hasStockCard, 'offline UI missing notice/card');
  await page.screenshot({ path: join(screenshotDir, 'e2e-offline.png') });
  await nav('manage');
  assert(
    (await page.locator('.manage-table tbody tr').count()) === 1,
    'management table should work offline',
  );
  await nav('conditions');
  await page.selectOption('[data-setting="price_basis"]', 'close');
  await page.waitForFunction(() => window.__bourseTest?.state.settings.price_basis === 'close');
  await page.selectOption('[data-setting="price_basis"]', 'last');
  await page.waitForFunction(() => window.__bourseTest?.state.settings.price_basis === 'last');
  pass(
    'اجرای آفلاین PWA با کش SQLite و امکان ویرایش',
    JSON.stringify({ source: offline.sourcePill, storage: offline.storage }),
  );
  await context.setOffline(false);
  await page.waitForTimeout(400);

  assert(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
  console.log('\nALL E2E CHECKS PASSED');
  console.log('Console errors captured:', consoleErrors.length);
  if (consoleErrors.length) console.log(consoleErrors.slice(0, 8).join('\n'));
} catch (error) {
  console.error('\nE2E FAILED:', error.message);
  try {
    await page.screenshot({ path: join(screenshotDir, 'e2e-failure.png'), fullPage: true });
    console.error('URL:', page.url());
    console.error('Errors:', pageErrors, consoleErrors.slice(0, 10));
    console.error(
      'State:',
      await page.evaluate(() => {
        const s = window.__bourseTest?.state;
        return s
          ? {
              ready: s.ready,
              view: s.view,
              watchlist: s.watchlist.length,
              stocks: s.stocks.length,
              jobs: Object.fromEntries(Object.entries(s.jobs).map(([k, v]) => [k, Boolean(v)])),
              modal: s.ui.modal?.type,
              sheet: s.ui.sheet,
              marketError: s.marketError,
              derivedErrors: s.derivedErrors,
            }
          : 'no state';
      }),
    );
  } catch {
    // ignore
  }
  process.exitCode = 1;
} finally {
  await context.close();
}
