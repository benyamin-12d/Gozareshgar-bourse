import { REFERENCE_DATE } from './tradingDates.js';

/**
 * حالت‌های مختلف پاسخ GetMarketOverview/1.
 * open/closed/pre/staleClosed از روی پاسخ واقعی ساده‌سازی شده‌اند.
 */
export const MARKET_OVERVIEW_VARIANTS = Object.freeze({
  open: {
    marketOverview: {
      indexLastValue: 2_520_000,
      indexChange: 20_000,
      marketState: 'O',
      marketStateTitle: 'باز',
      marketActivityDEven: REFERENCE_DATE,
      marketActivityZTotTran: 450_000,
      marketActivityQTotCap: 85_000_000_000_000,
    },
  },
  closed: {
    marketOverview: {
      indexLastValue: 2_500_000,
      indexChange: 15_000,
      marketState: 'F',
      marketStateTitle: 'بسته',
      marketActivityDEven: REFERENCE_DATE,
      marketActivityZTotTran: 450_000,
      marketActivityQTotCap: 85_000_000_000_000,
    },
  },
  pre: {
    marketOverview: {
      indexLastValue: 2_500_000,
      indexChange: 15_000,
      marketState: 'P',
      marketStateTitle: 'پیش از بازگشایی',
      marketActivityDEven: REFERENCE_DATE,
      marketActivityZTotTran: 0,
      marketActivityQTotCap: 0,
    },
  },
  staleClosed: {
    marketOverview: {
      indexLastValue: 2_500_000,
      indexChange: 15_000,
      marketState: 'F',
      marketStateTitle: 'بسته',
      marketActivityDEven: 20261224,
      marketActivityZTotTran: 0,
      marketActivityQTotCap: 0,
    },
  },
});
