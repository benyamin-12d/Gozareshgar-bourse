/**
 * تنها ماژول دسترسی به شبکه.
 * همهٔ URLهای TSETMC اینجا متمرکز هستند؛ برای تغییر میزبان یا واسط سازگار با CORS
 * مقدار VITE_API_BASE_URL را تنظیم کنید یا API_CONFIG.BASE_URL را در src/config.js عوض کنید.
 */
import { API_CONFIG } from './config.js';

export { API_CONFIG };

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{code?: string, status?: number|null, url?: string|null, cause?: unknown}} [options]
   */
  constructor(message, { code = 'unknown', status = null, url = null, cause = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.url = url;
    this.cause = cause;
  }
}

const ENDPOINTS = {
  time: () => '/StaticData/GetTime',
  marketWatch: () =>
    '/ClosingPrice/GetMarketWatch?market=0&industrialGroup=&showTraded=false&withBestLimits=true&hEven=0&RefID=0',
  instrumentInfo: (insCode) => `/Instrument/GetInstrumentInfo/${encodeURIComponent(insCode)}`,
  dailyMarketHistory: (date) => `/ClosingPrice/GetInstrmentsHistoryInDay/${encodeURIComponent(date)}`,
  priceHistory: (insCode) => `/ClosingPrice/GetClosingPriceDailyList/${encodeURIComponent(insCode)}/0`,
  priceHistoryTop: (insCode, top = 30) =>
    `/ClosingPrice/GetClosingPriceDailyList/${encodeURIComponent(insCode)}/${encodeURIComponent(top)}`,
  closingPriceInfo: (insCode) => `/ClosingPrice/GetClosingPriceInfo/${encodeURIComponent(insCode)}`,
  instrumentStateTop: (top = 10000) => `/MarketData/GetInstrumentStateTop/${encodeURIComponent(top)}`,
  clientTypeToday: (insCode) => `/ClientType/GetClientType/${encodeURIComponent(insCode)}/1/0`,
  clientTypeHistory: (insCode) => `/ClientType/GetClientTypeHistory/${encodeURIComponent(insCode)}`,
  indexLastAll: (flow = 1) => `/Index/GetIndexB1LastAll/All/${encodeURIComponent(flow)}`,
  marketOverview: (flow = 1) => `/MarketData/GetMarketOverview/${encodeURIComponent(flow)}`,
  indexHistory: (insCode) => `/Index/GetIndexB2History/${encodeURIComponent(insCode)}`,
  bestLimits: (insCode) => `/BestLimits/${encodeURIComponent(insCode)}`,
  bestLimitsHistory: (insCode, date) =>
    `/BestLimits/${encodeURIComponent(insCode)}/${encodeURIComponent(date)}`,
  staticThreshold: (insCode, date) =>
    `/MarketData/GetStaticThreshold/${encodeURIComponent(insCode)}/${encodeURIComponent(date)}`,
};

export const TOTAL_MARKET_INDEX_INS_CODE = '32097828799138957';

export function buildApiUrl(path, baseUrl = API_CONFIG.BASE_URL) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function queueBackfillUrls(insCode, date, baseUrl = API_CONFIG.BASE_URL) {
  return {
    history: buildApiUrl(ENDPOINTS.bestLimitsHistory(insCode, date), baseUrl),
    threshold: buildApiUrl(ENDPOINTS.staticThreshold(insCode, date), baseUrl),
  };
}

function messageForStatus(status) {
  if (status === 401 || status === 403) {
    return 'سرور بورس دسترسی از این شبکه را رد کرد. اتصال اینترنت، تحریم یا VPN را بررسی کنید.';
  }
  if (status === 404) return 'اطلاعات درخواستی در سرور بورس پیدا نشد.';
  if (status === 429) return 'تعداد درخواست‌ها زیاد شد؛ برنامه چند لحظه صبر می‌کند و دوباره تلاش می‌کند.';
  if (status >= 500) return 'سرور بورس موقتاً پاسخ نمی‌دهد؛ لطفاً کمی بعد دوباره تلاش کنید.';
  return `پاسخ نامعتبر از سرور بورس دریافت شد (کد ${status}).`;
}

function errorFromStatus(status, url) {
  if (status === 429) return new ApiError(messageForStatus(status), { code: 'rateLimit', status, url });
  if (status === 401 || status === 403) {
    return new ApiError(messageForStatus(status), { code: 'access', status, url });
  }
  if (status === 404) return new ApiError(messageForStatus(status), { code: 'notFound', status, url });
  if (status >= 500) return new ApiError(messageForStatus(status), { code: 'server', status, url });
  return new ApiError(messageForStatus(status), { code: 'http', status, url });
}

const RETRYABLE_CODES = new Set(['network', 'timeout', 'server', 'rateLimit']);

/**
 * ساخت کلاینت API با وابستگی‌های تزریق‌پذیر (برای تست).
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 *   performanceNow?: () => number,
 *   random?: () => number,
 *   setTimeoutImpl?: typeof setTimeout,
 *   clearTimeoutImpl?: typeof clearTimeout,
 *   config?: Partial<typeof API_CONFIG>,
 * }} [deps]
 */
export function createApiClient({
  fetchImpl = globalThis.fetch?.bind(globalThis),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  performanceNow = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now()),
  random = Math.random,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  config: configOverrides = {},
} = {}) {
  const config = Object.freeze({ ...API_CONFIG, ...configOverrides });
  let activeRequests = 0;
  let cooldownUntil = 0;
  const queue = [];

  function pumpQueue() {
    while (activeRequests < config.MAX_CONCURRENT && queue.length > 0) {
      const job = queue.shift();
      activeRequests += 1;
      Promise.resolve()
        .then(() => job.task())
        .then(job.resolve, job.reject)
        .finally(() => {
          activeRequests -= 1;
          pumpQueue();
        });
    }
  }

  function enqueue(task) {
    return new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      pumpQueue();
    });
  }

  function waitForCooldown() {
    const wait = cooldownUntil - now();
    return wait > 0 ? sleep(wait) : Promise.resolve();
  }

  /**
   * @param {string} url
   * @param {{timeoutMs?: number}} [options]
   */
  async function rawFetch(url, { timeoutMs = config.TIMEOUT_MS } = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeoutImpl(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        headers: { Accept: 'application/json, text/plain, */*' },
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new ApiError('زمان پاسخ سرور بورس به پایان رسید. اتصال اینترنت، تحریم یا VPN را بررسی کنید.', {
          code: 'timeout',
          url,
          cause: error,
        });
      }
      throw new ApiError('عدم دسترسی به سرور بورس. اتصال اینترنت، تحریم یا VPN را بررسی کنید.', {
        code: 'network',
        url,
        cause: error,
      });
    } finally {
      clearTimeoutImpl(timeoutId);
    }
  }

  /**
   * درخواست GET با محدودیت هم‌زمانی، timeout، retry با backoff و توقف موقت پس از 429.
   * @param {string} pathOrUrl
   * @param {{timeoutMs?: number, retries?: number}} [options]
   */
  async function requestUrl(pathOrUrl, { timeoutMs = config.TIMEOUT_MS, retries = config.MAX_RETRIES } = {}) {
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : buildApiUrl(pathOrUrl, config.BASE_URL);
    return enqueue(async () => {
      let attempt = 0;
      for (;;) {
        await waitForCooldown();
        try {
          const response = await rawFetch(url, { timeoutMs });
          if (response.status === 429) {
            cooldownUntil = Math.max(cooldownUntil, now() + config.RATE_LIMIT_COOLDOWN_MS);
            throw errorFromStatus(429, url);
          }
          if (!response.ok) throw errorFromStatus(response.status, url);
          const text = await response.text();
          try {
            return JSON.parse(text);
          } catch (error) {
            throw new ApiError('پاسخ سرور بورس قابل خواندن نبود. لطفاً دوباره تلاش کنید.', {
              code: 'invalidResponse',
              url,
              cause: error,
            });
          }
        } catch (error) {
          const apiError =
            error instanceof ApiError
              ? error
              : new ApiError('خطای ناشناخته در ارتباط با سرور بورس رخ داد.', { url, cause: error });
          if (RETRYABLE_CODES.has(apiError.code) && attempt < retries) {
            attempt += 1;
            if (apiError.code !== 'rateLimit') {
              const delay = config.RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(random() * 250);
              await sleep(delay);
            }
            continue;
          }
          throw apiError;
        }
      }
    });
  }

  const client = {
    config,
    requestUrl,
    buildUrl: (path) => buildApiUrl(path, config.BASE_URL),
    queueBackfillUrls: (insCode, date) => queueBackfillUrls(insCode, date, config.BASE_URL),

    getTime: () => requestUrl(ENDPOINTS.time(), { timeoutMs: config.FAST_TIMEOUT_MS, retries: 0 }),

    getMarketWatch: () => requestUrl(ENDPOINTS.marketWatch(), { timeoutMs: 35000 }),

    getInstrumentInfo: (insCode, options = {}) => requestUrl(ENDPOINTS.instrumentInfo(insCode), options),

    getDailyMarketHistory: (date) => requestUrl(ENDPOINTS.dailyMarketHistory(date), { timeoutMs: 35000 }),

    getPriceHistory: (insCode) => requestUrl(ENDPOINTS.priceHistory(insCode)),

    getPriceHistoryTop: (insCode, top = 30) =>
      requestUrl(ENDPOINTS.priceHistoryTop(insCode, top), { timeoutMs: 15000, retries: 1 }),

    getInstrumentStateTop: (top = 10000) =>
      requestUrl(ENDPOINTS.instrumentStateTop(top), { timeoutMs: 35000 }),

    getClosingPriceInfo: (insCode) => requestUrl(ENDPOINTS.closingPriceInfo(insCode)),

    getClientTypeToday: (insCode) => requestUrl(ENDPOINTS.clientTypeToday(insCode)),

    getClientTypeHistory: (insCode) => requestUrl(ENDPOINTS.clientTypeHistory(insCode)),

    getIndexLastAll: (flow = 1) => requestUrl(ENDPOINTS.indexLastAll(flow)),

    getMarketOverview: (flow = 1) => requestUrl(ENDPOINTS.marketOverview(flow)),

    getIndexHistory: (insCode = TOTAL_MARKET_INDEX_INS_CODE) => requestUrl(ENDPOINTS.indexHistory(insCode)),

    getBestLimits: (insCode) => requestUrl(ENDPOINTS.bestLimits(insCode)),

    /**
     * تست مستقیم CORS از مبدأ برنامه به GetTime. این تست از صف درخواست‌ها و retry استفاده نمی‌کند
     * تا خطای واقعی مرورگر (از جمله CORS) را شفاف نشان دهد.
     */
    async testDirectConnection() {
      const url = buildApiUrl(ENDPOINTS.time(), config.BASE_URL);
      const started = performanceNow();
      try {
        const response = await rawFetch(url, { timeoutMs: config.DIAGNOSTIC_TIMEOUT_MS });
        const latencyMs = Math.round(performanceNow() - started);
        const text = await response.text();
        if (!response.ok) {
          const apiError = errorFromStatus(response.status, url);
          return {
            ok: false,
            stage: 'http',
            status: response.status,
            latencyMs,
            url,
            code: apiError.code,
            message: apiError.message,
            hint:
              response.status === 403
                ? 'CDN بورس درخواست‌های خارج از ایران یا VPN را رد می‌کند. اتصال اینترنت یا VPN را تغییر دهید.'
                : 'پاسخ سرور را می‌توان خواند، اما کد وضعیت موفق نیست.',
            sample: text.slice(0, 160),
          };
        }
        return {
          ok: true,
          stage: 'done',
          status: response.status,
          latencyMs,
          url,
          message: 'اتصال مستقیم برقرار است و مرورگر پاسخ CDN بورس را می‌خواند (CORS مجاز است).',
          responseText: text.trim().slice(0, 120),
        };
      } catch (error) {
        const latencyMs = Math.round(performanceNow() - started);
        const apiError =
          error instanceof ApiError
            ? error
            : new ApiError('خطای ناشناخته در تست اتصال.', { code: 'unknown', url, cause: error });
        let hint = 'اتصال اینترنت، تحریم یا VPN را بررسی کنید.';
        if (apiError.code === 'network' || apiError.code === 'timeout') {
          hint =
            'اگر اینترنت برقرار است، احتمالاً مرورگر پاسخ را به‌دلیل CORS یا مسدود بودن CDN نمی‌پذیرد. اتصال اینترنت، تحریم یا VPN را بررسی کنید.';
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            hint = 'دستگاه آفلاین است؛ برای دریافت داده ابتدا اینترنت را وصل کنید.';
          }
        }
        return {
          ok: false,
          stage: 'fetch',
          status: apiError.status,
          latencyMs,
          url,
          code: apiError.code,
          message: apiError.message,
          hint,
        };
      }
    },
  };

  return client;
}

export const api = createApiClient();

export function apiGet(path, options) {
  return api.requestUrl(path, options);
}

export function testDirectConnection() {
  return api.testDirectConnection();
}

export function toPersianErrorMessage(error) {
  if (error instanceof ApiError) return error.message;
  if (error?.message) return error.message;
  return 'خطای ناشناخته رخ داد.';
}
