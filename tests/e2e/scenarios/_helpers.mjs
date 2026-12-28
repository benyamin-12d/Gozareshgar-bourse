async function addWatchlistStock(ctx, symbol, values = {}) {
  const { page } = ctx;
  await ctx.nav('manage');
  const addButton = (await page.locator('.page-heading [data-action="add-stock"]').count())
    ? '.page-heading [data-action="add-stock"]'
    : '.empty-state [data-action="add-stock"]';
  await page.click(addButton);
  await page.waitForSelector('#modal-root .modal');
  await page.fill('#stock-symbol', symbol);
  if (values.pickSuggestion !== false) {
    await page.waitForSelector('#symbol-suggestions .suggestion-item');
    await page.click(`#symbol-suggestions [data-action="pick-symbol"][data-symbol="${symbol}"]`);
  }
  if (values.buy !== undefined) await page.fill('#stock-buy', String(values.buy));
  if (values.sale !== undefined) await page.fill('#stock-sale', String(values.sale));
  if (values.note !== undefined) await page.fill('#stock-note', values.note);
  await page.click('#stock-form button[type="submit"]');
  await page.waitForSelector('#modal-root .modal', { state: 'detached' });
  await page.waitForFunction(
    (targetSymbol) => window.__bourseTest.state.watchlist.some((row) => row.symbol === targetSymbol),
    symbol,
  );
}

async function addStockAndWait(ctx, symbol, values = {}) {
  await addWatchlistStock(ctx, symbol, values);
  const insCode = await ctx.page.evaluate((targetSymbol) => {
    const s = window.__bourseTest.state;
    return s.stocksBySymbol.get(targetSymbol)?.insCode ?? null;
  }, symbol);
  ctx.assert(insCode, `stock ${symbol} not found`);
  await ctx.waitWatchlistIdle(String(insCode));
  return String(insCode);
}

export { addStockAndWait, addWatchlistStock };
