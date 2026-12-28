import { describe, expect, it, vi } from 'vitest';
import { createHarness } from './helpers/appHarness.js';
import { normalizeMarketWatch } from '../src/domain/normalize.js';
import { REFERENCE_DATE, marketWatchPayload } from './e2e/fixtures/index.js';

describe('store integration', () => {
  it('notifies subscribers when services write state through the store', async () => {
    const h = await createHarness();
    try {
      const listener = vi.fn();
      const unsubscribe = h.store.subscribe(listener);

      const { stocks } = normalizeMarketWatch(marketWatchPayload());
      h.services.core.setStocks(stocks);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(h.state);
      expect(h.state.stocks).toHaveLength(stocks.length);

      listener.mockClear();
      await h.services.session.ensureTradingDates({ force: true });
      expect(listener).toHaveBeenCalled();
      expect(h.state.tradingDates[0]).toBe(REFERENCE_DATE);
      expect(h.state.tradingDates.length).toBe(120);

      unsubscribe();
    } finally {
      await h.db.close();
    }
  });
});
