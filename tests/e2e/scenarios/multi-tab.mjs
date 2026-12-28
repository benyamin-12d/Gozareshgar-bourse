import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'multi-tab',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, context, assert, pass, state } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: false });
    await addStockAndWait(ctx, 'وبملت', { buy: 1000, sale: 1100 });

    const leaderBoot = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        role: s.tabRole,
        ready: s.ready,
        storage: s.storage,
        watchlist: s.watchlist.length,
        gateHidden: document.getElementById('tab-gate')?.hidden,
      };
    });
    assert(
      leaderBoot.role === 'leader' && leaderBoot.ready,
      `page1 not leader: ${JSON.stringify(leaderBoot)}`,
    );
    assert(leaderBoot.storage, 'page1 storage missing');
    assert(leaderBoot.gateHidden === true, 'gate must be hidden for leader');

    // Second tab: blocking gate, no SQLite, no jobs, no network boot.
    const callsBeforeSecondTab = state.metrics.total;
    const page2 = await context.newPage();
    await page2.goto(ctx.baseURL, { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('#tab-gate:not([hidden]) .tab-gate-card', { timeout: 15000 });
    const second = await page2.evaluate(() => {
      const s = window.__bourseTest.state;
      const gate = document.getElementById('tab-gate');
      return {
        role: s.tabRole,
        ready: s.ready,
        db: Boolean(s.db),
        repo: Boolean(s.repo),
        storage: s.storage,
        stocks: s.stocks.length,
        timer: Boolean(s.timer),
        gateText: gate?.innerText || '',
        appInert: Boolean(document.getElementById('app')?.inert),
      };
    });
    assert(second.role === 'follower', `page2 must be follower: ${JSON.stringify(second)}`);
    assert(second.ready === false && second.db === false && second.repo === false, 'follower opened app/DB');
    assert(second.stocks === 0 && second.storage === '', 'follower loaded data');
    assert(second.timer === false, 'follower started timers');
    assert(second.gateText.includes('برنامه در تب دیگری باز است'), 'gate title missing');
    assert(second.gateText.includes('استفاده در این تب'), 'takeover button missing');
    assert(second.appInert === true, 'background app should be inert under gate');
    await page2.waitForTimeout(300);
    assert(
      state.metrics.total === callsBeforeSecondTab,
      `follower made network requests: ${state.metrics.total - callsBeforeSecondTab}`,
    );
    await page2.screenshot({ path: 'test-results/e2e-multi-tab-gate.png' });
    pass('second tab blocked with no DB, jobs or network');

    // Takeover handshake: page2 requests, page1 yields, page2 initializes and reads SQLite data.
    await page2.click('#tab-gate [data-tab-action="takeover"]');
    await page.waitForSelector('#tab-gate:not([hidden]) .tab-gate-card', { timeout: 15000 });
    const page1Yielded = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        role: s.tabRole,
        ready: s.ready,
        db: Boolean(s.db),
        timer: Boolean(s.timer),
        gateText: document.getElementById('tab-gate')?.innerText || '',
      };
    });
    assert(page1Yielded.role === 'follower', `page1 did not yield: ${JSON.stringify(page1Yielded)}`);
    assert(page1Yielded.db === false && page1Yielded.timer === false, 'yielded leader kept DB/timer');
    assert(page1Yielded.ready === false, 'yielded leader still ready');
    assert(page1Yielded.gateText.includes('برنامه در تب دیگری باز است'), 'page1 gate missing');

    await ctx.waitIdleOn(page2, { requireDerived: false, requireCatalog: false, timeout: 30000 });
    const newLeader = await page2.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        role: s.tabRole,
        ready: s.ready,
        storage: s.storage,
        watchlist: s.watchlist.map((row) => row.symbol),
        stocks: s.stocks.length,
        gateHidden: document.getElementById('tab-gate')?.hidden,
      };
    });
    assert(newLeader.role === 'leader' && newLeader.ready, `page2 not leader: ${JSON.stringify(newLeader)}`);
    assert(newLeader.gateHidden === true, 'page2 gate still visible');
    assert(
      newLeader.watchlist.length === 1 && newLeader.watchlist[0] === 'وبملت',
      'watchlist data lost after takeover',
    );
    assert(newLeader.stocks >= 15, 'stocks missing after takeover');
    pass('takeover swaps leader, follower closes DB/timers, new leader reads shared SQLite');

    await page2.waitForTimeout(600);
    const followerIdle = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return { role: s.tabRole, ready: s.ready, marketLoading: s.marketLoading };
    });
    assert(followerIdle.role === 'follower' && followerIdle.ready === false, 'follower should remain idle');

    // Leader closes: lock is released and the waiting tab auto-acquires.
    await page2.close();
    await page.waitForFunction(
      () => {
        const s = window.__bourseTest?.state;
        return s?.tabRole === 'leader' && s.ready && !s.marketLoading;
      },
      null,
      { timeout: 30000, polling: 150 },
    );
    await ctx.waitIdle({ requireDerived: false, requireCatalog: false, timeout: 30000 });
    const reclaimed = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        role: s.tabRole,
        ready: s.ready,
        gateHidden: document.getElementById('tab-gate')?.hidden,
        watchlist: s.watchlist.map((row) => row.symbol),
        timer: Boolean(s.timer),
      };
    });
    assert(
      reclaimed.role === 'leader' && reclaimed.ready,
      `page1 did not reclaim leadership: ${JSON.stringify(reclaimed)}`,
    );
    assert(reclaimed.gateHidden === true && reclaimed.timer === true, 'leader UI not restored');
    assert(
      reclaimed.watchlist.length === 1 && reclaimed.watchlist[0] === 'وبملت',
      'watchlist missing after reclaim',
    );
    pass('closing leader releases lock and waiting tab continues automatically');
  },
};
