import { addStockAndWait } from './_helpers.mjs';

export default {
  name: 'halted-catalog',
  state: { overview: 'open', dailyMode: 'complete' },
  async run(ctx) {
    const { page, assert, pass } = ctx;
    await ctx.gotoApp();
    await ctx.waitIdle({ requireDerived: true, requireCatalog: true });

    const catalog = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const pick = (symbol) => {
        const stock = s.radarBase.find((item) => item.symbol === symbol);
        return stock
          ? {
              symbol: stock.symbol,
              halted: Boolean(stock.halted),
              pe: stock.pe,
              yesterday: stock.priceYesterday,
              volumeAvgDays: stock.volumeAvgDays,
              volumeAvg: stock.volumeAvg,
              sectorPe: stock.sectorPE,
            }
          : null;
      };
      return {
        base: s.radarBase.length,
        haltedCount: s.radarBase.filter((item) => item.halted).length,
        kavan: pick('کاوان'),
        vafirouzeh: pick('وفیروزه'),
        catalogMeta: s.catalogMeta,
        symbols: s.radarBase.map((item) => item.symbol),
      };
    });
    assert(
      catalog.base === 17 && catalog.haltedCount === 2,
      `catalog count mismatch: ${JSON.stringify(catalog)}`,
    );
    assert(catalog.kavan && catalog.vafirouzeh, 'halted symbols missing from radar base');
    assert(catalog.kavan.halted && catalog.vafirouzeh.halted, 'halted flags missing');
    assert(catalog.kavan.pe > 0 && catalog.vafirouzeh.pe > 0, 'halted P/E missing');
    assert(
      catalog.kavan.yesterday === 5550 && catalog.vafirouzeh.yesterday === 6200,
      'halted base values mismatch',
    );
    assert(
      catalog.kavan.volumeAvgDays >= 20 && catalog.vafirouzeh.volumeAvgDays >= 20,
      '20-day volume average missing',
    );
    assert(
      catalog.catalogMeta?.scannedAt && Number(catalog.catalogMeta.version) >= 2,
      'catalog meta not refreshed',
    );
    pass('halted catalog coverage with P/E and 20-day average volume', JSON.stringify(catalog.kavan));

    await ctx.nav('radar');
    await page.waitForSelector('.radar-card');
    const radarHalted = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.radar-card')];
      const card = cards.find((el) => el.querySelector('.symbol')?.textContent.trim() === 'کاوان');
      return { count: cards.length, text: card?.innerText || '' };
    });
    assert(radarHalted.count === 17, 'radar should include halted catalog symbols');
    assert(radarHalted.text.includes('متوقف'), 'halted badge missing in radar card');
    await ctx.screenshot('halted-radar', { fullPage: true });

    const insCode = await addStockAndWait(ctx, 'کاوان', { note: 'بررسی نماد متوقف' });
    await ctx.nav('daily');
    await page.waitForSelector('.stock-card');
    const daily = await page.evaluate(() => {
      const s = window.__bourseTest.state;
      const card = document.querySelector('.stock-card');
      return {
        cardText: card?.innerText || '',
        badge: Boolean(card?.querySelector('.badge-halted')),
        banner: Boolean(card?.querySelector('.halted-banner')),
        stockHalted: s.stocksByIns.get('55555555555555551')?.halted,
        alerts: s.report.alerts.map((alert) => ({ id: alert.id, symbol: alert.symbol })),
      };
    });
    assert(daily.stockHalted === true, `halted stock not on daily view: ${insCode}`);
    assert(daily.badge && daily.banner, `halted UI missing: ${JSON.stringify(daily)}`);
    assert(daily.cardText.includes('این نماد متوقف است'), 'halted banner text missing');
    assert(daily.cardText.includes('متوقف'), 'halted badge text missing');
    await ctx.screenshot('halted-daily', { fullPage: true });
    pass('halted stock appears in daily card with halted notices');
  },
};
