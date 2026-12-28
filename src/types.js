/**
 * Shared JSDoc typedefs for the Bourse PWA.
 * Runtime code imports these only via JSDoc `@type`/`@param` annotations.
 */

/** @typedef {{buy_price: number|null, sale_price: number|null, pe_cond_dir: string|null, pe_cond_pct: number|null, note: string, pmode: string, targetPrice: number|null, mode: string}} WatchlistRow */

/**
 * @typedef {Object} Stock
 * @property {string} insCode
 * @property {string} insID
 * @property {string} symbol
 * @property {string} name
 * @property {string} sectorCode
 * @property {number|null} pe
 * @property {number|null} eps
 * @property {number} priceLast
 * @property {number} priceClose
 * @property {number} priceYesterday
 * @property {number} volume
 * @property {number} value
 * @property {number} trades
 * @property {number|null} maxAllowed
 * @property {number|null} minAllowed
 * @property {string} board
 * @property {boolean} [halted]
 * @property {number|null} [haltedSince]
 * @property {string} [haltedTitle]
 * @property {number|null} [lastTradeDate]
 * @property {number|null} [queueUnavailable]
 */

/** @typedef {Object} SessionInfo
 * @property {number} tradeDate
 * @property {'live'|'daily'|'closing_info'} source
 * @property {boolean} isLive
 * @property {boolean} isPartial
 * @property {boolean} isStale
 * @property {string|null} capturedAt
 * @property {string|null} fetchedAt
 * @property {string|null} queueCapturedAt
 * @property {boolean} hasQueue
 * @property {Object|null} closingInfo
 */

/** @typedef {Object} ApiClient
 * @property {(pathOrUrl: string, options?: {timeoutMs?: number, retries?: number}) => Promise<any>} requestUrl
 * @property {() => Promise<any>} getMarketOverview
 * @property {() => Promise<any>} getMarketWatch
 * @property {() => Promise<any>} getIndexHistory
 * @property {(insCode: string, options?: object) => Promise<any>} getInstrumentInfo
 * @property {(date: number) => Promise<any>} getDailyMarketHistory
 * @property {(insCode: string) => Promise<any>} getClientTypeToday
 * @property {(insCode: string) => Promise<any>} getClientTypeHistory
 * @property {(insCode: string) => Promise<any>} getClosingPriceInfo
 * @property {(insCode: string) => Promise<any>} getPriceHistory
 * @property {(insCode: string, top?: number) => Promise<any>} getPriceHistoryTop
 * @property {(top?: number) => Promise<any>} getInstrumentStateTop
 */

export const APP_EVENTS = Object.freeze({
  READY: 'app:ready',
  SESSION_CHANGED: 'app:session-changed',
  TAB_ROLE_CHANGED: 'app:tab-role-changed',
});
