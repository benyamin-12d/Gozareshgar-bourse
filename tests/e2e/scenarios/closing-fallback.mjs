import { addWatchlistStock } from './_helpers.mjs';

export default {
  name: 'closing-fallback',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass, state } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });

    // Seed a cached live session and a watchlist row while the market is open.
    await addWatchlistStock(ctx, 'وبملت', { buy: 1000, sale: 1100 });
    await ctx.waitWatchlistIdle('77825336435751367');
    const seeded = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        live: s.sessionInfo?.isLive,
        liveSession: Boolean(s.liveSession),
        watchlist: s.watchlist.length,
      };
    });
    assert(
      seeded.live && seeded.liveSession && seeded.watchlist === 1,
      `seed failed: ${JSON.stringify(seeded)}`,
    );

    // Now the market closes: official daily file is missing, per-symbol closing info is available.
    state.overview = 'closed';
    state.dailyMode = 'missing';
    state.closingInfoMode = 'valid';
    await ctx.reload();
    await ctx.waitIdle({ requireDerived: false });

    const fallback = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const row = s.watchlist[0];
      const stock = s.stocksByIns.get(String(row.ins_code));
      const text = document.querySelector('#view-root').innerText;
      return {
        live: s.sessionInfo?.isLive,
        source: s.sessionInfo?.source,
        closingInfo: s.sessionInfo?.closingInfo || null,
        hasQueue: s.sessionInfo?.hasQueue,
        tradeDate: s.sessionInfo?.tradeDate,
        stockPriceClose: stock?.priceClose,
        stockVolume: stock?.volume,
        closingInfoApplied: stock?.closingInfoApplied,
        text,
        hasNotice: text.includes('اطلاعات پایانی تک‌نمادها'),
        hasOfficialNotice: text.includes('فایل رسمی پایان جلسه'),
        hasStaleNotice: text.includes('جدیدتر هنوز در دسترس نیست'),
      };
    });
    assert(fallback.live === false, 'closed fallback must not report live session');
    assert(fallback.tradeDate === 20261223, `unexpected fallback date: ${JSON.stringify(fallback)}`);
    assert(fallback.closingInfo?.count >= 1, `closingInfo missing: ${JSON.stringify(fallback.closingInfo)}`);
    assert(fallback.stockPriceClose === 1040, `closing info not applied: ${fallback.stockPriceClose}`);
    assert(fallback.stockVolume === 120_000_000, `closing info volume mismatch: ${fallback.stockVolume}`);
    assert(fallback.closingInfoApplied === true, 'closingInfoApplied flag missing');
    assert(fallback.hasNotice && fallback.hasOfficialNotice, 'closing-info notices missing');
    assert(fallback.hasStaleNotice === false, 'stale notice should not appear for same-date fallback');
    await ctx.screenshot('closing-fallback', { fullPage: true });
    pass(
      'incomplete/missing daily falls back to per-symbol closing info',
      JSON.stringify(fallback.closingInfo),
    );
  },
};
