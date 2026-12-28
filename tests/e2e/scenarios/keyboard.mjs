export default {
  name: 'keyboard',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: false });

    // Keyboard activation of "add stock": focus trigger + Enter.
    await ctx.nav('manage');
    const addButton = page
      .locator('.page-heading [data-action="add-stock"], .empty-state [data-action="add-stock"]')
      .first();
    await addButton.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#modal-root .modal');
    const initialFocus = await page.evaluate(() => document.activeElement?.id);
    assert(
      initialFocus === 'stock-symbol',
      `initial modal focus should be stock-symbol, got ${initialFocus}`,
    );

    // Tab cycles inside the modal dialog.
    let allInside = true;
    for (let index = 0; index < 25; index += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const dialog = document.querySelector('#modal-root [role="dialog"]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      if (!inside) allInside = false;
    }
    assert(allInside, 'Tab escaped the modal dialog');
    const backgroundInert = await page.evaluate(() => ({
      header: document.getElementById('app-header')?.hasAttribute('inert'),
      view: document.getElementById('view-root')?.hasAttribute('inert'),
      nav: document.getElementById('bottom-nav')?.hasAttribute('inert'),
      hidden: document.getElementById('view-root')?.getAttribute('aria-hidden'),
    }));
    assert(
      backgroundInert.header &&
        backgroundInert.view &&
        backgroundInert.nav &&
        backgroundInert.hidden === 'true',
      `background roots not inert: ${JSON.stringify(backgroundInert)}`,
    );

    // Escape closes and restores focus to the trigger.
    await page.keyboard.press('Escape');
    await page.waitForSelector('#modal-root .modal', { state: 'detached' });
    const restored = await page.evaluate(() => ({
      action: document.activeElement?.dataset?.action || null,
      inert: document.getElementById('view-root')?.hasAttribute('inert'),
    }));
    assert(restored.action === 'add-stock', `focus not restored to trigger: ${JSON.stringify(restored)}`);
    assert(restored.inert === false, 'inert not cleared after close');
    pass('modal: Enter opens, initial focus, Tab trap, Escape restores focus');

    // Keyboard opens filter sheet via Enter, Escape closes and returns focus.
    await ctx.nav('radar');
    const filterButton = page.locator('.page-heading [data-action="open-radar-filter"]');
    await filterButton.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#sheet-root .sheet');
    const sheetFocusInside = await page.evaluate(() => {
      const dialog = document.querySelector('#sheet-root .sheet');
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    assert(sheetFocusInside, 'sheet initial focus is not inside the dialog');
    for (let index = 0; index < 20; index += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const dialog = document.querySelector('#sheet-root .sheet');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      assert(inside, 'Tab escaped the filter sheet');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheet-root .sheet', { state: 'detached' });
    const focusAfterSheet = await page.evaluate(() => document.activeElement?.dataset?.action || null);
    assert(focusAfterSheet === 'open-radar-filter', `sheet focus not restored: ${focusAfterSheet}`);
    pass('filter sheet: keyboard open, focus trap, Escape restores focus');

    // Document title and live region update on view change.
    await ctx.nav('manage');
    const titles = await page.evaluate(() => ({
      title: document.title,
      live: document.getElementById('live-region')?.textContent || '',
    }));
    assert(titles.title.includes('مدیریت سهام'), `document title not updated: ${titles.title}`);
    assert(titles.live.includes('مدیریت سهام'), `live region not announcing view: ${titles.live}`);
    pass('view change updates document title and polite live region');
  },
};
