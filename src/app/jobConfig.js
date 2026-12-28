/**
 * Central background-job timing and retry constants.
 * Keeping these values in one frozen module prevents magic numbers drifting across services.
 */
const MINUTE_MS = 60 * 1000;

export const CATALOG_JOB = Object.freeze({
  initialDelayMs: 800,
  failureCooldownMs: 30 * MINUTE_MS,
  persistDebounceMs: 4000,
  retryDelayMs: 600,
});

export const WATCHLIST_JOB = Object.freeze({
  failureCooldownMs: MINUTE_MS,
});

export const MARKET_STATUS_JOB = Object.freeze({
  throttleMs: MINUTE_MS,
});

export const VOLUME_JOB = Object.freeze({
  failureCooldownMs: 10 * MINUTE_MS,
  partialRefreshCooldownMs: 15 * MINUTE_MS,
  keepDays: 120,
});

export const SECTOR_JOB = Object.freeze({
  failureCooldownMs: 0,
  forceClearsAttempted: true,
});

export const SESSION_JOB = Object.freeze({
  tradingDatesAttemptThrottleMs: 5 * MINUTE_MS,
  dailyRetryDelaysMs: Object.freeze([5, 10, 20, 30, 60, 120, 240].map((minutes) => minutes * MINUTE_MS)),
  dailyAttemptThrottleMs: 2 * MINUTE_MS,
});

export const CACHE_RETENTION = Object.freeze({
  successCooldownMs: 0,
  failureCooldownMs: 0,
  staleDays: 30,
  queueKeepDates: 240,
});
