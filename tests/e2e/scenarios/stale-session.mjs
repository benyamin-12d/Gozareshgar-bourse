export default {
  name: 'stale-session',
  now: '2026-12-24T12:30:00.000Z',
  state: { overview: 'staleClosed', dailyMode: 'complete', hiddenDailyDates: [20261224] },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });

    const info = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const header = document.querySelector('#app-header')?.innerText || '';
      const text = document.querySelector('#view-root').innerText;
      return {
        sessionTradeDate: s.sessionInfo?.tradeDate,
        source: s.sessionInfo?.source,
        isStale: s.sessionInfo?.isStale,
        liveOpen: s.liveOpen,
        marketStatus: s.marketStatus?.code,
        overviewDate: s.marketIndex?.tradeDate,
        dailyDate: s.dailySession?.tradeDate,
        header,
        text,
        hasMomken: (header + text).includes('ممکن است آخرین جلسهٔ بازار نباشد'),
        hasNewerUnavailable: (header + text).includes('جدیدتر هنوز در دسترس نیست'),
      };
    });
    assert(info.sessionTradeDate === 20261223, `expected session 20261223: ${JSON.stringify(info)}`);
    assert(info.source === 'daily', 'expected daily source');
    assert(info.dailyDate === 20261223, 'daily session date mismatch');
    assert(info.overviewDate === 20261224, 'overview activity date should be newer but without trades');
    assert(info.liveOpen === false, 'liveOpen must be false for closed market');
    assert(info.isStale === false, `actual session should not be marked stale: ${JSON.stringify(info)}`);
    assert(info.hasMomken === false, 'stale-session message should not be shown');
    assert(info.hasNewerUnavailable === false, 'newer-unavailable notice should not be shown');
    pass('closed overview with newer zero-activity date resolves to actual trading session');
  },
};
