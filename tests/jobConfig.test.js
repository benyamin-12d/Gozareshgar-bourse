import { describe, expect, it } from 'vitest';
import {
  CACHE_RETENTION,
  CATALOG_JOB,
  MARKET_STATUS_JOB,
  SECTOR_JOB,
  SESSION_JOB,
  VOLUME_JOB,
  WATCHLIST_JOB,
} from '../src/app/jobConfig.js';

describe('jobConfig', () => {
  it('exposes frozen timing configs matching service behavior', () => {
    expect(Object.isFrozen(CATALOG_JOB)).toBe(true);
    expect(CATALOG_JOB).toMatchObject({ initialDelayMs: 800, failureCooldownMs: 30 * 60 * 1000 });
    expect(WATCHLIST_JOB.failureCooldownMs).toBe(60 * 1000);
    expect(VOLUME_JOB).toMatchObject({
      failureCooldownMs: 10 * 60 * 1000,
      partialRefreshCooldownMs: 15 * 60 * 1000,
      keepDays: 120,
    });
    expect(SECTOR_JOB.failureCooldownMs).toBe(0);
    expect(SESSION_JOB.tradingDatesAttemptThrottleMs).toBe(5 * 60 * 1000);
    expect(SESSION_JOB.dailyAttemptThrottleMs).toBe(2 * 60 * 1000);
    expect([...SESSION_JOB.dailyRetryDelaysMs]).toEqual(
      [5, 10, 20, 30, 60, 120, 240].map((minutes) => minutes * 60 * 1000),
    );
    expect(CATALOG_JOB).toMatchObject({ persistDebounceMs: 4000, retryDelayMs: 600 });
    expect(MARKET_STATUS_JOB.throttleMs).toBe(60 * 1000);
    expect(CACHE_RETENTION).toMatchObject({
      successCooldownMs: 0,
      failureCooldownMs: 0,
      staleDays: 30,
      queueKeepDates: 240,
    });
  });
});
