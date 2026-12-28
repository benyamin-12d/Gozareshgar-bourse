import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'queue-backfill',
  state: { overview: 'open', dailyMode: 'complete', latencyMs: 20 },
  async run(ctx) {
    const { page, assert, pass, state } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });

    const insCode = await addStockAndWait(ctx, 'وبملت', { buy: 1000, sale: 1100 });
    await ctx.nav('daily');
    await page.waitForSelector('.stock-card');
    const button = `[data-action="start-queue-backfill"][data-ins-code="${insCode}"]`;
    await page.waitForSelector(button);

    await page.click(button);
    await page.waitForFunction(
      () => {
        const s = window.__bourseTest?.state;
        return s?.queueBackfill?.running && s.queueBackfill.done >= 2;
      },
      null,
      { timeout: 30000, polling: 100 },
    );
    const progress = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        done: s.queueBackfill?.done,
        total: s.queueBackfill?.total,
        failed: s.queueBackfill?.failed,
        controlText: document.querySelector('[data-queue-history]')?.innerText || '',
      };
    });
    assert(progress.total >= 10, `unexpected backfill total: ${JSON.stringify(progress)}`);
    assert(progress.controlText.includes('در حال ساخت تاریخچهٔ صف'), 'backfill progress text missing');

    await page.click('[data-action="cancel-queue-backfill"]');
    await page.waitForFunction(() => !window.__bourseTest.state.queueBackfill, null, { timeout: 15000 });
    await page.waitForFunction(
      (code) => {
        const s = window.__bourseTest.state;
        const coverage = s.queueCoverage?.get(String(code));
        return Boolean(coverage && coverage.cached >= 1);
      },
      insCode,
      { timeout: 15000 },
    );
    const afterCancel = await page.evaluate((code) => {
      const s = window.__bourseTest.state;
      return {
        coverage: s.queueCoverage.get(String(code)),
        running: Boolean(s.queueBackfill),
      };
    }, insCode);
    assert(afterCancel.running === false, 'backfill still running after cancel');
    assert(afterCancel.coverage.cached >= 1, 'cancelled backfill did not keep completed days');
    pass('backfill start and cancel keeps saved days', JSON.stringify(afterCancel.coverage));

    // Resume: start again and let it finish.
    await page.waitForSelector(button);
    await page.click(button);
    await page.waitForFunction(() => Boolean(window.__bourseTest.state.queueBackfill?.running), null, {
      timeout: 15000,
      polling: 100,
    });
    await page.waitForFunction(
      () => {
        const s = window.__bourseTest.state;
        return !s.queueBackfill && !s.jobs.queueBackfill;
      },
      null,
      { timeout: 60000, polling: 150 },
    );
    const finished = await page.evaluate((code) => {
      const s = window.__bourseTest.state;
      return {
        coverage: s.queueCoverage.get(String(code)),
        errors: s.queueBackfill?.errors ?? null,
        stats: Array.from(s.queueStats?.entries?.() || []),
      };
    }, insCode);
    assert(
      finished.coverage.cached === finished.coverage.total,
      `backfill incomplete: ${JSON.stringify(finished.coverage)}`,
    );
    assert(finished.coverage.missing === 0, 'missing days remain after resume');

    const metrics = state.metrics;
    const thresholdCalls = metrics.paths.filter((url) => url.includes('/GetStaticThreshold/')).length;
    const historyCalls = metrics.paths.filter((url) => url.includes('/BestLimits/')).length;
    assert(thresholdCalls >= finished.coverage.total, `threshold calls too low: ${thresholdCalls}`);
    assert(historyCalls >= finished.coverage.total, `history calls too low: ${historyCalls}`);
    assert(metrics.maxActive <= 3, `API concurrency exceeded 3: ${metrics.maxActive}`);
    pass(
      'backfill resume completes through the API queue',
      JSON.stringify({
        coverage: finished.coverage,
        thresholdCalls,
        historyCalls,
        maxActive: metrics.maxActive,
      }),
    );
    await ctx.screenshot('queue-backfill', { fullPage: true });
  },
};
