export default {
  name: 'open-market',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });

    const boot = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        ready: s.ready,
        storage: s.storage,
        stocks: s.stocks.length,
        active: s.stocks.filter((item) => !item.halted).length,
        halted: s.stocks.filter((item) => item.halted).length,
        sectors: s.sectorCache.size,
        volumeMap: s.volumeMap.size,
        live: s.sessionInfo?.isLive,
        source: s.sessionInfo?.source,
        tradeDate: s.sessionInfo?.tradeDate,
        overview: s.marketIndex?.tradeDate,
      };
    });
    assert(boot.ready, 'app not ready');
    assert(['opfs', 'indexeddb'].includes(boot.storage), `unexpected storage ${boot.storage}`);
    assert(boot.active === 15 && boot.halted === 2, `unexpected stock counts: ${JSON.stringify(boot)}`);
    assert(boot.live === true && boot.source === 'live', `expected live session: ${JSON.stringify(boot)}`);
    assert(boot.tradeDate === 20261223 && boot.overview === 20261223, 'unexpected trade date');
    assert(boot.sectors >= 3 && boot.volumeMap >= 15, 'derived jobs did not complete');
    pass('boot, live snapshot, derived jobs', JSON.stringify(boot));

    const sw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return null;
      const reg = await navigator.serviceWorker.ready;
      return {
        active: Boolean(reg.active),
        caches: await caches.keys(),
      };
    });
    assert(sw?.active, 'service worker not active');
    assert(
      sw.caches.some((name) => name.startsWith('bourse-pwa-')),
      'precache bucket missing',
    );
    pass('service worker active with content-hashed cache', JSON.stringify(sw));

    // Diagnostics / direct CORS probe goes through fixtures + summary/copy.
    await ctx.context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await ctx.nav('conditions');
    await page.waitForSelector('.diagnostic-card [data-action="open-diagnostics"]');
    await page.click('.diagnostic-card [data-action="open-diagnostics"]');
    await page.waitForFunction(() => window.__bourseTest.state.ui.diag?.status === 'done', null, {
      timeout: 20000,
    });
    const diag = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        ok: s.ui.diag.result?.ok,
        message: s.ui.diag.result?.message,
        text: document.querySelector('.diag-result')?.innerText || '',
        summary: s.ui.diag.summary,
        summaryText: document.querySelector('.diag-summary')?.innerText || '',
        hasCopyButton: Boolean(document.querySelector('[data-action="copy-diagnostics"]')),
      };
    });
    assert(diag.ok === true && diag.text.length > 0, `diagnostics failed: ${JSON.stringify(diag)}`);
    assert(diag.summary?.appVersion && diag.summary.schemaVersion >= 3, 'diagnostics summary missing');
    assert(diag.summary.sw?.active === true, 'diagnostics SW status missing');
    assert(diag.summary.storage && diag.summary.sqliteVersion, 'diagnostics storage/SQLite missing');
    assert(diag.summaryText.includes('خلاصهٔ وضعیت برنامه'), 'diagnostics summary section missing');
    assert(diag.summaryText.includes('نسخهٔ برنامه'), 'diagnostics rows missing');
    assert(diag.summaryText.includes('Service Worker'), 'diagnostics SW row missing');
    assert(diag.hasCopyButton, 'copy diagnostics button missing');
    await page.click('[data-action="copy-diagnostics"]');
    await page.waitForFunction(
      () => (document.querySelector('.toast-root')?.innerText || '').includes('کپی'),
      null,
      { timeout: 5000 },
    );
    const copiedText = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    assert(
      copiedText.includes('تشخیص گزارش‌گر بورس'),
      `clipboard diagnostics text missing: ${copiedText.slice(0, 80)}`,
    );
    assert(copiedText.includes('نسخهٔ برنامه'), 'clipboard text missing summary rows');
    await ctx.screenshot('open-diagnostics');
    await ctx.closeModal();
    pass('diagnostics direct connection, summary and copy', diag.message);

    // Add a stock with targets and custom P/E.
    await ctx.nav('manage');
    await page.click('.empty-state [data-action="add-stock"]');
    await page.waitForSelector('#modal-root .modal');
    await page.fill('#stock-symbol', 'فولاد');
    await page.waitForSelector('#symbol-suggestions .suggestion-item');
    await page.click('#symbol-suggestions [data-action="pick-symbol"][data-symbol="فولاد"]');
    assert((await page.inputValue('#stock-symbol')) === 'فولاد', 'symbol pick failed');
    await page.fill('#stock-buy', '5800');
    await page.fill('#stock-sale', '6350');
    await page.fill('#stock-note', 'یادداشت آزمایشی');
    await page.check('#pe-enabled');
    await page.selectOption('#pe-dir', 'expensive');
    await page.fill('#pe-pct', '10');
    await page.screenshot({ path: 'test-results/e2e-open-add-form.png' });
    await page.click('#stock-form button[type="submit"]');
    await page.waitForSelector('#modal-root .modal', { state: 'detached' });
    await page.waitForFunction(() => window.__bourseTest.state.watchlist.length === 1);
    const insCode = await page.evaluate(
      () => window.__bourseTest.state.stocksBySymbol.get('فولاد')?.insCode ?? null,
    );
    assert(insCode, 'فولاد missing from stocksBySymbol');
    await ctx.waitWatchlistIdle(String(insCode));

    const manage = await page.evaluate(() => {
      const s = window.__bourseTest.state;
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
      manage.row.symbol === 'فولاد' &&
        manage.row.buy_price === 5800 &&
        manage.row.sale_price === 6350 &&
        manage.row.pe_cond_dir === 'expensive' &&
        manage.row.pe_cond_pct === 10,
      `saved watchlist row mismatch: ${JSON.stringify(manage.row)}`,
    );
    pass('add stock, exact manage table, custom P/E saved');

    // Duplicate symbol is rejected.
    await page.click('.page-heading [data-action="add-stock"]');
    await page.waitForSelector('#modal-root .modal');
    await page.fill('#stock-symbol', 'فولاد');
    await page.click('#stock-form button[type="submit"]');
    await page.waitForFunction(() => {
      const el = document.getElementById('modal-error');
      return el && !el.hidden && el.textContent.includes('قبلاً');
    });
    await ctx.closeModal();
    pass('duplicate symbol rejected');

    // Daily view: card, tiles, alerts.
    await ctx.nav('daily');
    await page.waitForSelector('.stock-card');
    const daily = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        counts: s.report.counts,
        alerts: s.report.alerts.map((alert) => ({
          id: alert.id,
          symbol: alert.symbol,
          severity: alert.severity,
        })),
        cards: document.querySelectorAll('.stock-card').length,
        tiles: document.querySelectorAll('.summary-grid .summary-tile').length,
        text: document.querySelector('.stock-card').innerText,
        reportText: document.querySelector('#view-root').innerText,
        sourcePill: document.querySelector('.source-pill')?.innerText || '',
      };
    });
    assert(daily.cards === 1 && daily.tiles === 4, 'daily summary/card count mismatch');
    assert(daily.counts.nearSale >= 1 && daily.counts.nearBuy >= 1, 'near target alerts missing');
    assert(
      daily.alerts.some((alert) => alert.id === 'near_sale_below' && alert.symbol === 'فولاد'),
      'near_sale_below alert missing',
    );
    assert(
      daily.alerts.some((alert) => alert.id === 'pe_sector_custom' && alert.symbol === 'فولاد'),
      `custom P/E alert missing: ${JSON.stringify(daily.alerts)}`,
    );
    assert(
      daily.text.includes('P/E صنعت') &&
        daily.text.includes('سرانه حقیقی') &&
        daily.text.includes('وضعیت صف'),
      'daily card missing required fields',
    );
    assert(daily.sourcePill.includes('زنده'), `live source label missing: ${daily.sourcePill}`);
    await ctx.screenshot('open-daily', { fullPage: true });
    pass('daily report live flow with alerts', JSON.stringify(daily.counts));

    // Settings: change, invalid input rejected, rule toggle, persistence after reload.
    await ctx.nav('conditions');
    await page.waitForSelector('.settings-list');
    const conditions = await page.evaluate(() => ({
      settingsCount: document.querySelectorAll('[data-setting]').length,
      ruleCount: document.querySelectorAll('.rule-card').length,
      switches: document.querySelectorAll('[data-action="toggle-rule"]').length,
      textareas: document.querySelectorAll('#view-root textarea').length,
      text: document.querySelector('#view-root').innerText,
    }));
    assert(conditions.settingsCount === 11, `expected 11 setting controls, got ${conditions.settingsCount}`);
    assert(conditions.ruleCount === 12 && conditions.switches === 12, 'rule list mismatch');
    assert(conditions.textareas === 0, 'no JSON editor textarea expected');
    assert(!/تلگرام|اکسل|JSON|json|xlsx|ویرایشگر|افزونه/i.test(conditions.text), 'forbidden content found');

    await page.fill('[data-setting="near_buy_threshold_pct"]', '5');
    await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
    await page.waitForFunction(() => window.__bourseTest.state.settings.near_buy_threshold_pct === 5);
    await page.fill('[data-setting="near_sale_threshold_pct"]', '999');
    await page.dispatchEvent('[data-setting="near_sale_threshold_pct"]', 'change');
    await page.waitForFunction(() => window.__bourseTest.state.settings.near_sale_threshold_pct === 10);
    assert(
      (await page.inputValue('[data-setting="near_sale_threshold_pct"]')).includes('۱۰'),
      'invalid setting input was not reverted',
    );
    await page.click('[data-action="toggle-rule"][data-rule-id="near_buy_above"]');
    await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === false);
    await page.click('[data-action="toggle-rule"][data-rule-id="near_buy_above"]');
    await page.waitForFunction(() => window.__bourseTest.state.toggles.near_buy_above === true);

    await ctx.reload();
    await ctx.waitIdle({ requireDerived: true });
    const persisted = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        nearBuy: s.settings.near_buy_threshold_pct,
        nearSale: s.settings.near_sale_threshold_pct,
        watchlist: s.watchlist.length,
        symbol: s.watchlist[0]?.symbol,
        toggles: s.toggles.near_buy_above,
        alerts: s.report.alerts.map((alert) => alert.id),
      };
    });
    assert(persisted.nearBuy === 5 && persisted.nearSale === 10, 'settings not persisted');
    assert(persisted.watchlist === 1 && persisted.symbol === 'فولاد', 'watchlist not persisted');
    assert(persisted.toggles === true, 'rule toggle not persisted');
    assert(persisted.alerts.includes('pe_sector_custom'), 'alerts missing after reload');
    await ctx.nav('conditions');
    await page.fill('[data-setting="near_buy_threshold_pct"]', '10');
    await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
    await page.waitForFunction(() => window.__bourseTest.state.settings.near_buy_threshold_pct === 10);
    pass('settings validation and SQLite persistence across reload');

    // Radar: default alphabetical, filter apply/reset, refresh keeps filters.
    await ctx.nav('radar');
    await page.waitForSelector('.radar-card');
    const radarInitial = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const domSymbols = [...document.querySelectorAll('.radar-card .symbol')].map((el) =>
        el.textContent.trim(),
      );
      const expected = s.radarBase.map((item) => item.symbol).sort((a, b) => a.localeCompare(b, 'fa'));
      return {
        filters: s.radarState.filters,
        sort: s.radarState.sort,
        base: s.radarBase.length,
        cards: domSymbols.length,
        symbols: domSymbols,
        expected,
        chips: document.querySelectorAll('.filter-chip').length,
      };
    });
    assert(radarInitial.filters === null && radarInitial.sort === null, 'radar must start with no filters');
    assert(radarInitial.base === 17 && radarInitial.cards === 17, 'radar default list mismatch');
    assert(
      JSON.stringify(radarInitial.symbols) === JSON.stringify(radarInitial.expected),
      'radar default order is not alphabetical',
    );
    assert(radarInitial.chips === 0, 'radar should show no active filter chips');

    await page.click('.page-heading [data-action="open-radar-filter"]');
    await page.waitForSelector('#radar-filter-form');
    await page.check('#f-pe_gap-enabled');
    await page.selectOption('#f-pe_gap-mode', 'cheaper');
    await page.fill('#f-pe_gap-threshold', '15');
    await page.click('#radar-filter-form button[type="submit"]');
    await page.waitForSelector('#radar-filter-form', { state: 'detached' });
    const filtered = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        filters: s.radarState.filters,
        expectedCount: s.radarBase.filter(
          (stock) => Number.isFinite(stock.peGap) && stock.peGap <= -15 + 1e-9,
        ).length,
        cards: document.querySelectorAll('.radar-card').length,
        chips: [...document.querySelectorAll('.filter-chip')].map((el) => el.textContent.trim()),
        text: document.querySelector('.radar-card')?.innerText || '',
      };
    });
    assert(filtered.filters?.pe_gap?.enabled === true, 'radar filter not applied');
    assert(
      filtered.expectedCount > 0 && filtered.cards === filtered.expectedCount,
      'filtered radar count mismatch',
    );
    assert(filtered.chips.length >= 1, 'active filter chips missing');
    assert(
      filtered.text.includes('P/E سهم') && filtered.text.includes('اختلاف P/E'),
      'radar card fields missing',
    );
    await ctx.screenshot('open-radar-filtered', { fullPage: true });

    // Manual refresh preserves filters.
    const beforeRefresh = await page.evaluate(() => window.__bourseTest.state.snapshotFetchedAt);
    await page.click('#app-header [data-action="refresh-market"]');
    await page.waitForFunction(
      (before) => {
        const s = window.__bourseTest.state;
        return s.snapshotFetchedAt && s.snapshotFetchedAt !== before && !s.marketLoading && !s.jobs.market;
      },
      beforeRefresh,
      { timeout: 30000, polling: 100 },
    );
    await ctx.waitIdle({ requireDerived: true });
    assert(
      (await page.evaluate(() => window.__bourseTest.state.radarState.filters?.pe_gap?.enabled)) === true,
      'filters lost on refresh',
    );
    await page.click('.active-filters [data-action="reset-radar-filters"]');
    await page.waitForFunction(
      () =>
        window.__bourseTest.state.radarState.filters === null &&
        window.__bourseTest.state.radarState.sort === null,
    );
    assert((await page.locator('.radar-card').count()) === 17, 'radar did not return to full list');
    pass('radar default order, filtering, refresh persistence, reset');

    // 360px overflow across views.
    await page.setViewportSize({ width: 360, height: 780 });
    for (const view of ['daily', 'radar', 'manage', 'conditions']) {
      await ctx.nav(view);
      const dims = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert(
        dims.scrollWidth <= 361 && dims.bodyWidth <= 361,
        `overflow in view ${view}: ${JSON.stringify(dims)}`,
      );
    }
    await ctx.nav('daily');
    await ctx.screenshot('open-daily-360', { fullPage: true });
    pass('no horizontal overflow at 360px across all views');
  },
};
