import {
  DEFAULT_RADAR_CHANGE_DAYS,
  RADAR_FILTERS,
  RADAR_SORT_MAP,
  RULES,
  computeRadarChangePct,
} from './registry.js';
import { comparePersian } from '../utils/format.js';

const SEVERITY_ORDER = { alert: 0, warning: 1, info: 2 };

export function evaluateRulesForStock(stock, watchlistRow, settings, toggles = {}) {
  const alerts = [];
  const dataWarnings = [];
  if (!stock) return { alerts, dataWarnings };

  for (const rule of RULES) {
    if (!rule.scopes.includes('watchlist')) continue;
    if (toggles[rule.id] === false) continue;
    const result = rule.evaluate(stock, settings, watchlistRow ?? {}, {});
    if (!result) continue;
    if (result.triggered) {
      alerts.push(result);
    } else if (result.dataWarning) {
      dataWarnings.push({ ruleId: rule.id, message: result.dataWarning });
    }
  }

  alerts.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  return { alerts, dataWarnings };
}

/**
 * @param {{items: Array<{watchlistRow: object, stock: object|null}>, settings: object, toggles: object}} input
 */
export function evaluateWatchlistReport({ items, settings, toggles }) {
  const reportItems = [];
  const allAlerts = [];
  const dataIssues = [];
  const counts = {
    total: items.length,
    positive: 0,
    negative: 0,
    buyQueues: 0,
    sellQueues: 0,
    warnings: 0,
    alerts: 0,
    infos: 0,
    nearSale: 0,
    nearBuy: 0,
    unavailable: 0,
  };

  for (const item of items) {
    const { watchlistRow, stock } = item;
    const { alerts, dataWarnings } = evaluateRulesForStock(stock, watchlistRow, settings, toggles);

    if (!stock) {
      counts.unavailable += 1;
    } else {
      if (stock.changePct > 0) counts.positive += 1;
      if (stock.changePct < 0) counts.negative += 1;
      if (stock.queue?.active && stock.queue.side === 'buy') counts.buyQueues += 1;
      if (stock.queue?.active && stock.queue.side === 'sell') counts.sellQueues += 1;
    }

    for (const alert of alerts) {
      allAlerts.push({ ...alert, symbol: stock?.symbol ?? watchlistRow.symbol, insCode: stock?.insCode ?? watchlistRow.ins_code ?? null });
      if (alert.severity === 'warning') counts.warnings += 1;
      else if (alert.severity === 'alert') counts.alerts += 1;
      else counts.infos += 1;
      if (['near_sale_below', 'near_sale_above'].includes(alert.id)) counts.nearSale += 1;
      if (['near_buy_above', 'near_buy_below'].includes(alert.id)) counts.nearBuy += 1;
    }

    for (const warning of dataWarnings) {
      dataIssues.push({
        symbol: stock?.symbol ?? watchlistRow.symbol,
        ruleId: warning.ruleId,
        message: `${stock?.symbol ?? watchlistRow.symbol}: ${warning.message}`,
      });
    }

    reportItems.push({ watchlistRow, stock, alerts, dataWarnings });
  }

  allAlerts.sort((a, b) => {
    const sev = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sev !== 0) return sev;
    return comparePersian(a.symbol, b.symbol);
  });

  return { items: reportItems, alerts: allAlerts, dataIssues, counts };
}

function compareMetric(a, b, metric) {
  if (metric === 'symbol') return comparePersian(a?.symbol, b?.symbol);
  const left = a?.[metric];
  const right = b?.[metric];
  const leftValid = typeof left === 'number' && Number.isFinite(left);
  const rightValid = typeof right === 'number' && Number.isFinite(right);
  if (!leftValid && !rightValid) return comparePersian(a?.symbol, b?.symbol);
  if (!leftValid) return 1;
  if (!rightValid) return -1;
  if (left === right) return comparePersian(a?.symbol, b?.symbol);
  return left - right;
}

export function sortRadarStocks(stocks, sort, options = {}) {
  const option = sort?.field ? RADAR_SORT_MAP.get(sort.field) : null;
  const copy = [...stocks];
  if (!option) {
    copy.sort((a, b) => comparePersian(a.symbol, b.symbol));
    return copy;
  }
  const direction = sort?.dir === 'desc' ? -1 : 1;
  const requestedDays = Number(options.changeDays);
  const changeDays =
    Number.isFinite(requestedDays) && requestedDays >= 1
      ? Math.floor(requestedDays)
      : DEFAULT_RADAR_CHANGE_DAYS;
  const metricValue = (stock) =>
    option.metric === 'changePct' ? computeRadarChangePct(stock, changeDays) : stock?.[option.metric];
  copy.sort((a, b) => {
    const metric = option.metric;
    if (metric === 'symbol') return comparePersian(a.symbol, b.symbol) * direction;
    const left = metricValue(a);
    const right = metricValue(b);
    const leftValid = typeof left === 'number' && Number.isFinite(left);
    const rightValid = typeof right === 'number' && Number.isFinite(right);
    if (!leftValid && !rightValid) return comparePersian(a.symbol, b.symbol);
    if (!leftValid) return 1;
    if (!rightValid) return -1;
    const comparison = left - right;
    if (comparison === 0) return comparePersian(a.symbol, b.symbol);
    return comparison * direction;
  });
  return copy;
}

/**
 * فیلتر و مرتب‌سازی رادار فقط با تنظیمات اعمال‌شده توسط کاربر اجرا می‌شود.
 * اگر filters خالی باشد، هیچ فیلتری اعمال نمی‌شود و ترتیب پیش‌فرض الفبایی است.
 */
export function applyRadarFilters(stocks, filtersState, sort, settings) {
  const requestedDays = Number(filtersState?.change_pct?.days);
  const changeDays =
    Number.isFinite(requestedDays) && requestedDays >= 1
      ? Math.floor(requestedDays)
      : DEFAULT_RADAR_CHANGE_DAYS;
  if (!filtersState || Object.keys(filtersState).length === 0) {
    return sortRadarStocks(stocks, null, { changeDays });
  }
  const filtered = stocks.filter((stock) => {
    for (const filter of RADAR_FILTERS) {
      const value = filtersState[filter.id];
      if (!value?.enabled) continue;
      if (!filter.evaluate(stock, value, settings)) return false;
    }
    return true;
  });
  return sortRadarStocks(filtered, sort, { changeDays });
}

export function isAnyRadarFilterEnabled(filtersState) {
  if (!filtersState) return false;
  return RADAR_FILTERS.some((filter) => filtersState[filter.id]?.enabled);
}
