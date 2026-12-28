/**
 * Shared JSDoc typedefs for the Bourse PWA.
 * Runtime code imports these only via JSDoc `@type`/`@param` annotations.
 */

/** @typedef {{
 *   id?: number|null,
 *   symbol: string,
 *   ins_code?: string|null,
 *   name?: string,
 *   buy_price?: number|null,
 *   sale_price?: number|null,
 *   note?: string,
 *   pe_cond_dir?: 'cheaper'|'expensive'|null,
 *   pe_cond_pct?: number|null,
 *   created_at?: string,
 *   updated_at?: string,
 * }} WatchlistRow */

/**
 * @typedef {Object} Stock
 * @property {string} insCode
 * @property {string} insID
 * @property {string} symbol
 * @property {string} name
 * @property {string} sectorCode
 * @property {number|null} pe
 * @property {number|null} [eps]
 * @property {number|null} [shares]
 * @property {number} priceLast
 * @property {number} priceClose
 * @property {number} priceYesterday
 * @property {number} [priceFirst]
 * @property {number} [dayMin]
 * @property {number} [dayMax]
 * @property {number} [volume]
 * @property {number} [value]
 * @property {number} [trades]
 * @property {number|null} [maxAllowed]
 * @property {number|null} [minAllowed]
 * @property {string} [board]
 * @property {string} [sectorName]
 * @property {number|null} [sectorPe]
 * @property {boolean} [sectorPeEstimated]
 * @property {Array<object>} [bestLimits]
 * @property {boolean} [queueUnavailable]
 * @property {boolean} [halted]
 * @property {number|null} [haltedSince]
 * @property {string} [haltedTitle]
 * @property {number|null} [lastTradeDate]
 * @property {boolean} [closingInfoApplied]
 * @property {number|null} [closingInfoDate]
 */

/** @typedef {{date: number, fetchedAt?: string|null, count: number, baseDate?: number|null, baseSource?: string|null, sameDate?: boolean}} ClosingInfoApplied */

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
 * @property {ClosingInfoApplied|null} closingInfo
 */

/** @typedef {{
 *   getState: () => any,
 *   setState: (patchOrUpdater: any) => any,
 *   mutate: (mutator: (draft: any) => void) => any,
 *   update: (updater: (state: any) => any) => any,
 *   subscribe: (listener: (state: any) => void) => () => any,
 * }} Store */

/** @typedef {{
 *   ok: boolean,
 *   value?: any,
 *   error?: Error,
 *   skipped?: boolean,
 * }} JobRunResult */

/** @typedef {{
 *   name: string,
 *   running: boolean,
 *   active: boolean,
 *   progress: Record<string, any>,
 *   lastError: Error|null,
 *   lastSuccessAt: number|null,
 *   lastErrorAt: number|null,
 *   cooldownUntil: number,
 *   setProgress: (patch?: Record<string, any>) => void,
 *   run: (task: (ctx: {setProgress: Function, name: string, options: Record<string, any>}) => any, options?: Record<string, any>) => Promise<JobRunResult>,
 *   resetCooldown: () => void,
 * }} JobRunner */

/** @typedef {{
 *   format: string,
 *   version: number,
 *   exportedAt: string,
 *   watchlist: WatchlistRow[],
 *   settings: Record<string, any>,
 *   ruleToggles: Record<string, boolean>,
 * }} BackupPayload */

/** @typedef {{
 *   label: string,
 *   value: string,
 * }} DiagnosticsRow */

/** @typedef {{
 *   generatedAt: string,
 *   appVersion: string,
 *   schemaVersion: number|null,
 *   sqliteVersion: string,
 *   storage: string,
 *   dbSizeBytes: number|null,
 *   tableCounts: Record<string, number>,
 *   sw: Record<string, any>|null,
 *   session: {source: string|null, tradeDate: number|null, isLive: boolean, isStale: boolean, closingInfoCount: number},
 *   watchlistCount: number,
 *   catalogCount: number,
 *   haltedCount: number,
 *   queueRows: number,
 *   dailyVolumeRows: number,
 *   rows: DiagnosticsRow[],
 * }} DiagnosticsSummary */

/** @typedef {Object} ApiClient
 * @property {(pathOrUrl: string, options?: {timeoutMs?: number, retries?: number}) => Promise<any>} requestUrl
 * @property {(insCode: string, date: number) => {threshold: string, history: string}} queueBackfillUrls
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
