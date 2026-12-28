export default {
  name: 'rate-limit-recovery',
  timeoutMs: 90000,
  state: { overview: 'open', dailyMode: 'complete', fail429Once: true },
  async run(ctx) {
    const { page, assert, pass, state } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true, timeout: 70000 });

    const metrics = state.metrics;
    const result = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        ready: s.ready,
        live: s.sessionInfo?.isLive,
        stocks: s.stocks.length,
        marketError: s.marketError,
        toasts: document.querySelector('.toast-root')?.innerText || '',
        maxActive: null,
      };
    });
    assert(metrics.byStatus[429] >= 1, `expected one 429 response: ${JSON.stringify(metrics.byStatus)}`);
    assert(result.ready && result.live, `app did not recover after 429: ${JSON.stringify(result)}`);
    assert(result.stocks >= 15, 'stocks missing after retry');
    assert(!result.marketError, `market error persisted after recovery: ${result.marketError}`);
    assert(metrics.maxActive <= 3, `concurrency exceeded limit during retry: ${metrics.maxActive}`);
    pass(
      '429 once waits cooldown and recovers without user action',
      JSON.stringify({ byStatus: metrics.byStatus, maxActive: metrics.maxActive }),
    );
    void page;
  },
};
