import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'closed-session',
  now: '2026-12-23T13:15:00.000Z',
  state: { overview: 'closed', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true });

    const boot = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      return {
        live: s.sessionInfo?.isLive,
        source: s.sessionInfo?.source,
        tradeDate: s.sessionInfo?.tradeDate,
        status: s.marketStatus?.label,
        statusCode: s.marketStatus?.code,
        stocks: s.stocks.length,
        liveSession: Boolean(s.liveSession),
        sourcePill: document.querySelector('.source-pill')?.innerText || '',
      };
    });
    assert(boot.live === false, `expected closed display: ${JSON.stringify(boot)}`);
    assert(boot.source === 'daily', `expected daily source: ${JSON.stringify(boot)}`);
    assert(boot.tradeDate === 20261223, 'unexpected trade date');
    assert(boot.statusCode === 'closed', `expected closed status: ${JSON.stringify(boot)}`);
    assert(boot.liveSession === false, 'closed boot must not have a live session');
    assert(boot.stocks >= 15, 'stocks missing');
    assert(boot.sourcePill.includes('رسمی'), `official source label missing: ${boot.sourcePill}`);
    pass('closed market uses official daily file', JSON.stringify(boot));

    const insCode = await addStockAndWait(ctx, 'وبملت', { buy: 1000, sale: 1100, note: 'صف خرید' });
    await ctx.nav('daily');
    await page.waitForSelector('.stock-card');
    const daily = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const text = document.querySelector('#view-root').innerText;
      const card = document.querySelector('.stock-card')?.innerText || '';
      return {
        counts: s.report.counts,
        card,
        text,
        session: s.sessionInfo,
        hasClosingNotice: text.includes('فایل رسمی پایان جلسه'),
      };
    });
    assert(
      daily.counts.nearSale >= 1 && daily.counts.nearBuy >= 1,
      `near target alerts missing: ${JSON.stringify(daily.counts)}`,
    );
    assert(
      daily.card.includes('وضعیت صف این جلسه ثبت نشده'),
      `queue-unavailable label missing in official daily card: ${daily.card.slice(0, 300)}`,
    );
    assert(daily.text.includes('وضعیت صف برای این جلسه ثبت نشده است'), 'queue-unavailable notice missing');
    assert(daily.card.includes('P/E صنعت') && daily.card.includes('سرانه حقیقی'), 'card fields missing');
    assert(
      daily.hasClosingNotice === false,
      'official complete session should not show closing fallback notice',
    );
    await ctx.screenshot('closed-daily', { fullPage: true });
    pass('closed daily flow with official data and no fallback notice');
    void insCode;
  },
};
