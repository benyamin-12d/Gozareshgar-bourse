import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'backup-restore',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });
    await addStockAndWait(ctx, 'فولاد', { buy: 5800, sale: 6350, note: 'پشتیبان' });

    // Change settings and a rule toggle.
    await ctx.nav('conditions');
    await page.waitForSelector('.settings-list');
    await page.fill('[data-setting="near_buy_threshold_pct"]', '12');
    await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
    await page.waitForFunction(() => window.__bourseTest.state.settings.near_buy_threshold_pct === 12);
    await page.click('[data-action="toggle-rule"][data-rule-id="near_sale_below"]');
    await page.waitForFunction(() => window.__bourseTest.state.toggles.near_sale_below === false);

    // Export backup file via UI.
    await ctx.nav('manage');
    await page.waitForSelector('.backup-panel');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-action="export-backup"]'),
    ]);
    const downloadPath = await download.path();
    const exported = JSON.parse(readFileSync(downloadPath, 'utf8'));
    assert(exported.format === 'bourse-pwa-backup' && exported.version === 1, 'backup shape mismatch');
    assert(
      exported.watchlist.length === 1 && exported.watchlist[0].symbol === 'فولاد',
      'watchlist not exported',
    );
    assert(
      exported.watchlist[0].buy_price === 5800 && exported.watchlist[0].sale_price === 6350,
      'targets not exported',
    );
    assert(exported.settings.near_buy_threshold_pct === 12, 'setting not exported');
    assert(exported.ruleToggles.near_sale_below === false, 'rule toggle not exported');
    assert(!JSON.stringify(exported).includes('created_at'), 'timestamps must not be in backup rows');
    await download.saveAs('test-results/backup-export.json');
    pass('export downloads valid JSON with watchlist, settings and rules');

    // Modify state so restore has visible effect, then import.
    await page.click('[data-action="delete-stock"]');
    await page.waitForSelector('#modal-root .modal');
    await page.click('#modal-root [data-action="confirm-delete"]');
    await page.waitForSelector('#modal-root .modal', { state: 'detached' });
    await page.waitForFunction(() => window.__bourseTest.state.watchlist.length === 0);
    await ctx.nav('conditions');
    await page.fill('[data-setting="near_buy_threshold_pct"]', '8');
    await page.dispatchEvent('[data-setting="near_buy_threshold_pct"]', 'change');
    await page.waitForFunction(() => window.__bourseTest.state.settings.near_buy_threshold_pct === 8);
    await page.click('[data-action="toggle-rule"][data-rule-id="near_sale_below"]');
    await page.waitForFunction(() => window.__bourseTest.state.toggles.near_sale_below === true);

    await ctx.nav('manage');
    await page.click('[data-action="import-backup"]');
    await page.waitForSelector('#backup-file');
    await page.setInputFiles('#backup-file', {
      name: 'my-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(exported), 'utf8'),
    });
    await page.waitForSelector('#backup-preview');
    const preview = await page.evaluate(() => {
      const modal = window.__bourseTest.state.ui.modal;
      return {
        summary: modal?.draft?.summary,
        fileName: modal?.draft?.fileName,
        replaceChecked: document.getElementById('backup-replace')?.checked,
        text: document.getElementById('backup-preview')?.innerText || '',
      };
    });
    assert(preview.fileName === 'my-backup.json', 'preview filename missing');
    assert(preview.replaceChecked === false, 'replace checkbox must default to unchecked (merge default)');
    assert(
      preview.summary.add === 1 &&
        preview.summary.settingsCount === Object.keys(exported.settings).length &&
        preview.summary.rulesCount === Object.keys(exported.ruleToggles).length,
      `preview counts mismatch: ${JSON.stringify(preview.summary)}`,
    );
    assert(
      preview.text.includes('واچ‌لیست') && preview.text.includes('اعمال بازیابی'),
      'preview content missing',
    );
    await ctx.screenshot('backup-preview');
    await page.click('#modal-root [data-action="confirm-backup-import"]');
    await page.waitForSelector('#modal-root .modal', { state: 'detached' });
    await page.waitForFunction(
      () =>
        window.__bourseTest.state.watchlist.length === 1 &&
        window.__bourseTest.state.settings.near_buy_threshold_pct === 12 &&
        window.__bourseTest.state.toggles.near_sale_below === false,
    );
    const restored = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        watchlist: s.watchlist.map((row) => ({ symbol: row.symbol, buy: row.buy_price, note: row.note })),
        nearBuy: s.settings.near_buy_threshold_pct,
        nearSale: s.settings.near_sale_threshold_pct,
        toggle: s.toggles.near_sale_below,
      };
    });
    assert(
      restored.watchlist[0].symbol === 'فولاد' && restored.watchlist[0].note === 'پشتیبان',
      'watchlist not restored',
    );
    assert(
      restored.nearBuy === 12 && restored.nearSale === 10 && restored.toggle === false,
      'settings/rules not restored',
    );
    await ctx.reload();
    await ctx.waitIdle({ requireDerived: false });
    const afterReload = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        watchlist: s.watchlist.map((row) => row.symbol),
        nearBuy: s.settings.near_buy_threshold_pct,
        toggle: s.toggles.near_sale_below,
      };
    });
    assert(
      afterReload.watchlist.length === 1 && afterReload.watchlist[0] === 'فولاد',
      'watchlist lost after reload',
    );
    assert(
      afterReload.nearBuy === 12 && afterReload.toggle === false,
      'restored settings/rules lost after reload',
    );
    pass('import preview + merge restore persists across reload');

    // Invalid file rejected without DB changes.
    await ctx.nav('manage');
    await page.click('[data-action="import-backup"]');
    await page.waitForSelector('#backup-file');
    await page.setInputFiles('#backup-file', {
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{not valid json', 'utf8'),
    });
    await page.waitForSelector('#backup-error:not([hidden])');
    const badError = await page.locator('#backup-error').innerText();
    assert(badError.includes('JSON'), `unexpected invalid-file error: ${badError}`);
    const unchanged = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return { watchlist: s.watchlist.length, nearBuy: s.settings.near_buy_threshold_pct };
    });
    assert(unchanged.watchlist === 1 && unchanged.nearBuy === 12, 'invalid file changed app state');

    // Wrong format also rejected.
    await page.setInputFiles('#backup-file', {
      name: 'other.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'something-else', version: 1 }), 'utf8'),
    });
    await page.waitForFunction(() => {
      const el = document.getElementById('backup-error');
      return el && !el.hidden && el.textContent.includes('format');
    });
    await ctx.closeModal();
    pass('invalid backup files are rejected without DB changes');
  },
};
