import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'offline',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, context, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });
    await addStockAndWait(ctx, 'وبملت', { buy: 1000, sale: 1100 });

    // Ensure the service worker controls this page.
    let controlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
    if (!controlled) {
      await ctx.reload();
      await ctx.waitIdle({ requireDerived: false });
      controlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
    }
    assert(controlled, 'service worker does not control the page before offline test');

    await context.setOffline(true);
    try {
      await ctx.reload();
      await ctx.waitIdle({ requireDerived: false, requireCatalog: false, timeout: 30000 });
      const offline = await page.evaluate(() => {
        const s = window.__bourseTest.state;
        const text = document.querySelector('#view-root')?.innerText ?? '';
        return {
          ready: s.ready,
          offline: s.offline,
          stocks: s.stocks.length,
          watchlist: s.watchlist.length,
          storage: s.storage,
          online: s.online,
          hasOfflineNotice: text.includes('آفلاین') || document.body.innerText.includes('آفلاین'),
          hasStockCard: Boolean(document.querySelector('.stock-card')),
          text: text.slice(0, 600),
        };
      });
      assert(offline.ready && offline.offline, `offline boot failed: ${JSON.stringify(offline)}`);
      assert(offline.stocks >= 15 && offline.watchlist === 1, 'cached data missing offline');
      assert(offline.hasOfflineNotice, 'offline notice missing');
      assert(offline.hasStockCard, 'cached stock card missing offline');

      await ctx.nav('manage');
      assert(
        (await page.locator('.manage-table tbody tr').count()) === 1,
        'manage table not working offline',
      );
      await ctx.nav('conditions');
      await page.selectOption('[data-setting="price_basis"]', 'close');
      await page.waitForFunction(() => window.__bourseTest.state.settings.price_basis === 'close');
      await page.selectOption('[data-setting="price_basis"]', 'last');
      await page.waitForFunction(() => window.__bourseTest.state.settings.price_basis === 'last');
      await ctx.screenshot('offline');
      pass(
        'offline boot from service worker cache + SQLite with editable UI',
        JSON.stringify({ storage: offline.storage }),
      );
    } finally {
      await context.setOffline(false);
    }
  },
};
