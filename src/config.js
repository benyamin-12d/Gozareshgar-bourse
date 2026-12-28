/**
 * پیکربندی مشترک برنامه (بدون وابستگی به شبکه یا DOM).
 * UI و ماژول شبکه هر دو می‌توانند این مقادیر را بخوانند.
 */
export const API_CONFIG = Object.freeze({
  BASE_URL: import.meta.env?.VITE_API_BASE_URL || 'https://cdn.tsetmc.com/api',
  TIMEOUT_MS: 25000,
  FAST_TIMEOUT_MS: 15000,
  DIAGNOSTIC_TIMEOUT_MS: 12000,
  MAX_CONCURRENT: 3,
  MAX_RETRIES: 2,
  RATE_LIMIT_COOLDOWN_MS: 15000,
  RETRY_BASE_DELAY_MS: 700,
});

const appVersion = typeof globalThis.__APP_VERSION__ === 'string' ? globalThis.__APP_VERSION__ : '1.0.0';

export const APP_INFO = Object.freeze({
  version: appVersion,
});
