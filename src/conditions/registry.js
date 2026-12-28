import {
  formatDecimal,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRial,
  formatVolume,
  isValidNumber,
  parseNumberInput,
} from '../utils/format.js';

export const QUEUE_MIN_HISTORY_DAYS = 2;
export const DEFAULT_FLOW_DOMINANCE_PCT = 50;
export const DEFAULT_RADAR_CHANGE_DAYS = 16;
const EPS = 1e-9;

export const SETTING_PARAMS = [
  {
    key: 'near_sale_threshold_pct',
    label_fa: 'آستانهٔ نزدیک شدن به قیمت هدف فروش',
    description_fa: 'اگر قیمت به اندازهٔ این درصد به قیمت هدف فروش نزدیک شود، هشدار داده می‌شود.',
    unit: '٪',
    type: 'number',
    default: 10,
    min: 0.1,
    max: 100,
    step: 0.5,
  },
  {
    key: 'near_buy_threshold_pct',
    label_fa: 'آستانهٔ نزدیک شدن به قیمت هدف خرید',
    description_fa: 'آستانهٔ مستقل از قیمت هدف فروش برای نزدیک شدن قیمت به قیمت هدف خرید.',
    unit: '٪',
    type: 'number',
    default: 10,
    min: 0.1,
    max: 100,
    step: 0.5,
  },
  {
    key: 'queue_volume_increase_pct',
    label_fa: 'آستانهٔ جهش حجم صف',
    description_fa: 'حداقل درصد افزایش حجم صف نسبت به میانگین روزهای صف‌دار قبلی.',
    unit: '٪',
    type: 'number',
    default: 30,
    min: 1,
    max: 1000,
    step: 1,
  },
  {
    key: 'queue_history_days',
    label_fa: 'پنجرهٔ روزهای تاریخچهٔ صف',
    description_fa:
      'تعداد روزهای معاملاتی اخیر قبل از جلسهٔ جاری؛ داخل همین پنجره روزهای صف‌دار همان جهت شمرده و میانگین حجم صف آن‌ها گرفته می‌شود.',
    unit: 'روز',
    type: 'number',
    default: 30,
    min: QUEUE_MIN_HISTORY_DAYS,
    max: 120,
    step: 1,
  },
  {
    key: 'real_flow_days',
    label_fa: 'بازهٔ سرانهٔ حقیقی',
    description_fa: 'تعداد روزهای اخیر برای مقایسهٔ جمع سرانهٔ خریداران و فروشندگان حقیقی.',
    unit: 'روز',
    type: 'number',
    default: 15,
    min: 1,
    max: 60,
    step: 1,
  },
  {
    key: 'real_flow_dominance_pct',
    label_fa: 'آستانهٔ برتری سرانهٔ حقیقی',
    description_fa:
      'حداقل درصد برتری جمع سرانهٔ یک طرف نسبت به طرف دیگر؛ مثلاً ۵۰ یعنی خریدار حداقل ۵۰٪ بیشتر از فروشنده باشد (یا برعکس).',
    unit: '٪',
    type: 'number',
    default: DEFAULT_FLOW_DOMINANCE_PCT,
    min: 0,
    max: 1000,
    step: 1,
  },
  {
    key: 'change_days',
    label_fa: 'بازهٔ تغییر قیمت',
    description_fa: 'تعداد روزهای معاملاتی برای نمایش تغییر قیمت سهم‌های بدون قیمت هدف خرید/فروش.',
    unit: 'روز',
    type: 'number',
    default: 12,
    min: 1,
    max: 60,
    step: 1,
  },
  {
    key: 'volume_avg_days',
    label_fa: 'تعداد روزهای میانگین حجم',
    description_fa:
      'میانگین حجم معاملات در این تعداد روز معاملاتی گذشته (بدون احتساب جلسهٔ جاری) محاسبه می‌شود.',
    unit: 'روز',
    type: 'number',
    default: 20,
    min: 5,
    max: 60,
    step: 1,
  },
  {
    key: 'volume_surge_pct',
    label_fa: 'آستانهٔ جهش حجم معاملات',
    description_fa: 'حداقل درصد افزایش حجم معاملات نسبت به میانگین حجم روزهای گذشته.',
    unit: '٪',
    type: 'number',
    default: 30,
    min: 1,
    max: 2000,
    step: 1,
  },
  {
    key: 'price_basis',
    label_fa: 'مبنای قیمت',
    description_fa: 'قیمت مبنای محاسبهٔ فاصله‌ها و درصد تغییر: آخرین قیمت معامله یا قیمت پایانی.',
    unit: '',
    type: 'select',
    default: 'last',
    options: [
      { value: 'last', label_fa: 'آخرین قیمت' },
      { value: 'close', label_fa: 'قیمت پایانی' },
    ],
  },
  {
    key: 'refresh_seconds',
    label_fa: 'فاصلهٔ به‌روزرسانی خودکار',
    description_fa: 'در ساعات بازار و وقتی برنامه فعال است، اسنپ‌شات بازار با این فاصله دریافت می‌شود.',
    unit: 'ثانیه',
    type: 'number',
    default: 60,
    min: 15,
    max: 300,
    step: 5,
  },
];

export const SETTING_PARAM_MAP = new Map(SETTING_PARAMS.map((param) => [param.key, param]));

export function defaultSettings() {
  return Object.fromEntries(SETTING_PARAMS.map((param) => [param.key, param.default]));
}

export function getSettingParam(key) {
  return SETTING_PARAM_MAP.get(key) ?? null;
}

export function normalizeSettingValue(key, rawValue) {
  const param = SETTING_PARAM_MAP.get(key);
  if (!param) return null;
  if (param.type === 'select') {
    return param.options.some((option) => option.value === rawValue) ? rawValue : null;
  }
  const parsed = parseNumberInput(rawValue);
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return null;
  if (Number.isFinite(param.min) && parsed < param.min) return null;
  if (Number.isFinite(param.max) && parsed > param.max) return null;
  return parsed;
}

function positive(value) {
  return isValidNumber(value) && value > 0;
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function ruleParams(...keys) {
  return keys;
}

function distanceMessage({ symbol, basisPrice, target, distance, threshold, kind }) {
  const distanceText = formatPercent(Math.abs(distance), { signed: false });
  const thresholdText = formatPercent(threshold, { signed: false });
  if (kind === 'sale-below') {
    return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال است و تا قیمت هدف فروش ${formatPrice(target)} ریال حدود ${distanceText} فاصله دارد (آستانه: ${thresholdText}).`;
  }
  if (kind === 'sale-above') {
    return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال، کمی بالاتر از قیمت هدف فروش ${formatPrice(target)} ریال است (${distanceText} بالاتر، آستانه: ${thresholdText}).`;
  }
  if (kind === 'sale-far') {
    return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال، بیش از ${distanceText} بالاتر از قیمت هدف فروش ${formatPrice(target)} ریال قرار دارد.`;
  }
  if (kind === 'buy-above') {
    return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال است و تا قیمت هدف خرید ${formatPrice(target)} ریال حدود ${distanceText} فاصله دارد (آستانه: ${thresholdText}).`;
  }
  if (kind === 'buy-below') {
    return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال، کمی پایین‌تر از قیمت هدف خرید ${formatPrice(target)} ریال است (${distanceText} پایین‌تر، آستانه: ${thresholdText}).`;
  }
  return `${symbol}: قیمت ${formatPrice(basisPrice)} ریال، بیش از ${distanceText} پایین‌تر از قیمت هدف خرید ${formatPrice(target)} ریال است.`;
}

function createRule(config) {
  const { evaluate, badge, message, ...meta } = config;
  return {
    ...meta,
    paramDefs: (meta.params || []).map((key) => SETTING_PARAM_MAP.get(key)).filter(Boolean),
    evaluate(stock, settings, watchlistRow = {}, context = {}) {
      const result = evaluate(stock, settings, watchlistRow, context);
      if (!result) return null;
      if (result.triggered === false) {
        return {
          ...result,
          id: meta.id,
          severity: result.severity ?? meta.severity,
          title: meta.title_fa,
          important: Boolean(meta.important),
        };
      }
      return {
        ...result,
        id: meta.id,
        severity: result.severity ?? meta.severity,
        title: meta.title_fa,
        important: Boolean(meta.important),
        badge: badge ? badge(result, stock, settings, watchlistRow, context) : meta.title_fa,
        message: message ? message(result, stock, settings, watchlistRow, context) : meta.title_fa,
      };
    },
    badge,
    message,
  };
}

export const RULES = [
  createRule({
    id: 'near_sale_below',
    title_fa: 'نزدیک شدن به قیمت هدف فروش از پایین',
    description_fa:
      'وقتی قیمت کمتر از قیمت هدف فروش است و فاصلهٔ آن تا قیمت هدف فروش از آستانهٔ تعیین‌شده کمتر یا برابر است.',
    severity: 'warning',
    important: true,
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_sale_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.sale_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_sale_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (target / basis - 1) * 100;
      if (distance >= -EPS && distance <= threshold + EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'نزدیک فروش';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'sale-below',
      });
    },
  }),
  createRule({
    id: 'near_sale_above',
    title_fa: 'قیمت کمی بالاتر از قیمت هدف فروش',
    description_fa: 'وقتی قیمت از قیمت هدف فروش عبور کرده اما فاصلهٔ آن بیشتر از آستانهٔ تعیین‌شده نیست.',
    severity: 'warning',
    important: true,
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_sale_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.sale_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_sale_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (target / basis - 1) * 100;
      if (distance < -EPS && distance >= -threshold - EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'بالاتر از فروش';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'sale-above',
      });
    },
  }),
  createRule({
    id: 'above_sale_far',
    title_fa: 'عبور از قیمت هدف فروش',
    description_fa:
      'وقتی قیمت بیش از آستانهٔ تعیین‌شده بالاتر از قیمت هدف فروش قرار گرفته است؛ این مورد اطلاع‌رسانی است.',
    severity: 'info',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_sale_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.sale_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_sale_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (target / basis - 1) * 100;
      if (distance < -threshold - EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'عبور از فروش';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'sale-far',
      });
    },
  }),
  createRule({
    id: 'near_buy_above',
    title_fa: 'نزدیک شدن به قیمت هدف خرید از بالا',
    description_fa:
      'وقتی قیمت بالاتر از قیمت هدف خرید است و فاصلهٔ آن تا قیمت هدف خرید از آستانهٔ خرید کمتر یا برابر است.',
    severity: 'warning',
    important: true,
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_buy_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.buy_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_buy_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (basis / target - 1) * 100;
      if (distance >= -EPS && distance <= threshold + EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'نزدیک خرید';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'buy-above',
      });
    },
  }),
  createRule({
    id: 'near_buy_below',
    title_fa: 'رسیدن به قیمت هدف خرید یا کمی پایین‌تر',
    description_fa:
      'وقتی قیمت به قیمت هدف خرید رسیده یا کمی پایین‌تر از آن است و فاصله از آستانهٔ خرید بیشتر نیست.',
    severity: 'warning',
    important: true,
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_buy_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.buy_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_buy_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (basis / target - 1) * 100;
      if (distance < -EPS && distance >= -threshold - EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'نزدیک خرید';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'buy-below',
      });
    },
  }),
  createRule({
    id: 'below_buy_far',
    title_fa: 'پایین‌تر از قیمت هدف خرید با فاصلهٔ زیاد',
    description_fa:
      'وقتی قیمت بیش از آستانهٔ تعیین‌شده پایین‌تر از قیمت هدف خرید قرار گرفته است؛ این مورد اطلاع‌رسانی است.',
    severity: 'info',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('near_buy_threshold_pct'),
    evaluate(stock, settings, row) {
      const target = row.buy_price;
      const basis = stock.basisPrice;
      const threshold = Number(settings.near_buy_threshold_pct);
      if (!positive(target) || !positive(basis) || !finite(threshold)) return null;
      const distance = (basis / target - 1) * 100;
      if (distance < -threshold - EPS) {
        return { triggered: true, distancePct: distance, basisPrice: basis, target, threshold };
      }
      return null;
    },
    badge() {
      return 'زیر قیمت هدف خرید';
    },
    message(result, stock) {
      return distanceMessage({
        symbol: stock.symbol,
        basisPrice: result.basisPrice,
        target: result.target,
        distance: result.distancePct,
        threshold: result.threshold,
        kind: 'buy-far',
      });
    },
  }),
  createRule({
    id: 'queue_volume_surge',
    title_fa: 'جهش حجم صف',
    description_fa:
      'در پنجرهٔ N روز معاملاتی اخیر، روزهای صف‌دار هم‌جهت (خرید یا فروش) شمرده و میانگین سقف حجم صف آن‌ها گرفته می‌شود؛ اگر حجم صف امروز حداقل به اندازهٔ آستانه از این میانگین بیشتر باشد، هشدار داده می‌شود.',
    severity: 'alert',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('queue_volume_increase_pct', 'queue_history_days'),
    evaluate(stock, settings) {
      const queue = stock.queue;
      const stats = stock.queueStats;
      const threshold = Number(settings.queue_volume_increase_pct);
      const windowDays = Math.max(1, Math.floor(Number(settings.queue_history_days) || 30));
      if (!queue?.active || !positive(queue.volume) || !finite(threshold)) return null;
      const sideLabel = queue.side === 'sell' ? 'فروش' : 'خرید';
      if (!stats || !(stats.count > 0) || !positive(stats.avgVolume)) {
        const coverage = stock.queueCoverage;
        if (coverage && Number(coverage.total) > 0 && Number(coverage.missing) > 0) {
          return {
            triggered: false,
            dataWarning: `تاریخچهٔ صف ${formatNumber(windowDays)} روزه هنوز کامل دریافت نشده است، برای دریافت/تکمیل تاریخچه، بر روی دکمه ساخت تاریخچهٔ صف ${formatNumber(windowDays)} روزه در کارت نماد کلیک کنید.`,
          };
        }
        return {
          triggered: false,
          dataWarning: `در ${formatNumber(windowDays)} روز معاملاتی قبل، روز صف‌دار ${sideLabel} برای این سهم ثبت نشده است.`,
        };
      }
      const surgePct = (queue.volume / stats.avgVolume - 1) * 100;
      if (surgePct >= threshold - EPS) {
        return {
          triggered: true,
          side: queue.side,
          currentVolume: queue.volume,
          avgVolume: stats.avgVolume,
          historyDays: stats.count,
          windowDays,
          queueVolumeChangePct: surgePct,
          surgePct,
          threshold,
        };
      }
      return null;
    },
    badge(result) {
      return result.side === 'sell' ? 'جهش صف فروش' : 'جهش صف خرید';
    },
    message(result) {
      const sideLabel = result.side === 'sell' ? 'فروش' : 'خرید';
      return `حجم صف ${sideLabel} ${formatPercent(result.surgePct, { signed: true })} بیشتر از میانگین ${formatNumber(result.historyDays)} روز صف‌دار قبلی است.`;
    },
  }),
  createRule({
    id: 'real_buyer_15d',
    title_fa: 'برتری سرانهٔ خریدار حقیقی',
    description_fa:
      'وقتی جمع سرانهٔ خریداران حقیقی در بازهٔ تعیین‌شده حداقل به اندازهٔ آستانهٔ برتری، بیشتر از جمع سرانهٔ فروشندگان حقیقی باشد.',
    severity: 'warning',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('real_flow_days', 'real_flow_dominance_pct'),
    evaluate(stock, settings) {
      const flow = stock.flow;
      if (!flow || flow.validDays <= 0 || flow.verdict !== 'buyer') return null;
      return {
        triggered: true,
        buyerSum: flow.buyerSum,
        sellerSum: flow.sellerSum,
        days: flow.days,
        usedDays: flow.validDays,
        estimated: flow.estimated,
        threshold: Number(settings.real_flow_dominance_pct),
        dominancePct: flow.dominancePct,
      };
    },
    badge() {
      return 'سرانه خرید حقیقی بیشتر';
    },
    message(result, stock) {
      const estimate = result.estimated ? ' (شامل دادهٔ برآوردی امروز)' : '';
      const thresholdText = formatPercent(result.threshold, { signed: false });
      return `${stock.symbol}: جمع سرانهٔ خریداران حقیقی در ${result.days} روز اخیر (${formatRial(result.buyerSum)}) حداقل ${thresholdText} بیشتر از جمع سرانهٔ فروشندگان (${formatRial(result.sellerSum)}) است${estimate}.`;
    },
  }),
  createRule({
    id: 'real_seller_15d',
    title_fa: 'برتری سرانهٔ فروشنده حقیقی',
    description_fa:
      'وقتی جمع سرانهٔ فروشندگان حقیقی در بازهٔ تعیین‌شده حداقل به اندازهٔ آستانهٔ برتری، بیشتر از جمع سرانهٔ خریداران حقیقی باشد.',
    severity: 'warning',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('real_flow_days', 'real_flow_dominance_pct'),
    evaluate(stock, settings) {
      const flow = stock.flow;
      if (!flow || flow.validDays <= 0 || flow.verdict !== 'seller') return null;
      return {
        triggered: true,
        buyerSum: flow.buyerSum,
        sellerSum: flow.sellerSum,
        days: flow.days,
        usedDays: flow.validDays,
        estimated: flow.estimated,
        threshold: Number(settings.real_flow_dominance_pct),
        dominancePct: flow.dominancePct,
      };
    },
    badge() {
      return 'سرانه فروش حقیقی بیشتر';
    },
    message(result, stock) {
      const estimate = result.estimated ? ' (شامل دادهٔ برآوردی امروز)' : '';
      const thresholdText = formatPercent(result.threshold, { signed: false });
      return `${stock.symbol}: جمع سرانهٔ فروشندگان حقیقی در ${result.days} روز اخیر (${formatRial(result.sellerSum)}) حداقل ${thresholdText} بیشتر از جمع سرانهٔ خریداران (${formatRial(result.buyerSum)}) است${estimate}.`;
    },
  }),
  createRule({
    id: 'real_equal',
    title_fa: 'نبود برتری سرانهٔ حقیقی',
    description_fa:
      'وقتی برتری جمع سرانهٔ هیچ‌کدام از خریداران و فروشندگان حقیقی در بازهٔ تعیین‌شده به آستانهٔ برتری نرسد.',
    severity: 'info',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams('real_flow_days', 'real_flow_dominance_pct'),
    evaluate(stock, settings) {
      const flow = stock.flow;
      if (!flow || flow.validDays <= 0 || flow.verdict !== 'equal') return null;
      return {
        triggered: true,
        buyerSum: flow.buyerSum,
        sellerSum: flow.sellerSum,
        days: flow.days,
        usedDays: flow.validDays,
        estimated: flow.estimated,
        threshold: Number(settings.real_flow_dominance_pct),
        dominancePct: flow.dominancePct,
      };
    },
    badge() {
      return 'سرانه حقیقی برابر';
    },
    message(result, stock) {
      const thresholdText = formatPercent(result.threshold, { signed: false });
      return `${stock.symbol}: در ${result.days} روز اخیر، برتری سرانهٔ خریداران و فروشندگان حقیقی به آستانهٔ ${thresholdText} نرسیده است (${formatRial(result.buyerSum)} در برابر ${formatRial(result.sellerSum)}).`;
    },
  }),
  createRule({
    id: 'pe_sector_custom',
    title_fa: 'نزدیک شدن به P/E صنعت (شرط اختصاصی سهم)',
    description_fa:
      'فقط برای سهم‌هایی که در مدیریت سهام شرط P/E اختصاصی دارند؛ فاصلهٔ P/E سهم تا P/E صنعت را نسبت به P/E صنعت می‌سنجد. عدد درصد آستانهٔ نزدیکی است؛ مثلاً با P/E صنعت ۲۰ و آستانهٔ ۱۰٪ در جهت ارزان‌تر، محدودهٔ ۱۸ تا ۲۰ (ارزان‌تر نزدیک به صنعت) و عبور نزدیک تا ۲۲ هشدار می‌دهد و P/E خیلی ارزان‌تر از ۱۸ هشدار نزدیکی ندارد.',
    severity: 'warning',
    scopes: ['watchlist'],
    enabledByDefault: true,
    params: ruleParams(),
    evaluate(stock, settings, row) {
      const direction = row?.pe_cond_dir;
      const threshold = Number(row?.pe_cond_pct);
      if (direction !== 'cheaper' && direction !== 'expensive') return null;
      if (!finite(threshold) || threshold <= 0) return null;
      if (!positive(stock.pe) || !positive(stock.sectorPE)) {
        return {
          triggered: false,
          dataWarning: 'شرط P/E اختصاصی فعال است ولی P/E سهم یا P/E صنعت در دسترس نیست.',
        };
      }
      const gap = (stock.pe / stock.sectorPE - 1) * 100;
      const absGap = Math.abs(gap);
      const near = absGap <= threshold + EPS;
      const base = {
        direction,
        gap,
        stockPe: stock.pe,
        sectorPe: stock.sectorPE,
        sectorPeEstimated: !!stock.sectorPeEstimated,
        threshold,
      };
      if (absGap <= EPS) {
        return { ...base, triggered: true, kind: 'reach', severity: 'warning' };
      }
      if (direction === 'cheaper') {
        if (gap < -EPS) {
          // سمت ارزان‌تر از صنعت: نزدیک شدن از پایین تا رسیدن به P/E صنعت
          return near ? { ...base, triggered: true, kind: 'near-approach', severity: 'warning' } : null;
        }
        // عبور به سمت گران‌تر از صنعت
        return near
          ? { ...base, triggered: true, kind: 'near-cross', severity: 'warning' }
          : { ...base, triggered: true, kind: 'far-cross', severity: 'info' };
      }
      // جهت گران‌تر از صنعت: نزدیک شدن از بالا تا رسیدن به P/E صنعت
      if (gap > EPS) {
        return near ? { ...base, triggered: true, kind: 'near-approach', severity: 'warning' } : null;
      }
      // عبور به سمت ارزان‌تر از صنعت
      return near
        ? { ...base, triggered: true, kind: 'near-cross', severity: 'warning' }
        : { ...base, triggered: true, kind: 'far-cross', severity: 'info' };
    },
    badge(result) {
      if (result.kind === 'reach') return 'P/E برابر صنعت';
      if (result.kind === 'near-approach') {
        return result.direction === 'cheaper' ? 'نزدیک P/E صنعت (ارزان‌تر)' : 'نزدیک P/E صنعت (گران‌تر)';
      }
      if (result.kind === 'near-cross') {
        return result.direction === 'cheaper' ? 'کمی گران‌تر از صنعت' : 'کمی ارزان‌تر از صنعت';
      }
      return 'عبور از P/E صنعت';
    },
    message(result, stock) {
      const stockPe = formatDecimal(result.stockPe, 2);
      const sectorPe = formatDecimal(result.sectorPe, 2);
      const gapText = formatPercent(Math.abs(result.gap), { signed: false });
      const thresholdText = formatPercent(result.threshold, { signed: false });
      const estimate = result.sectorPeEstimated ? ' (P/E صنعت تخمینی)' : '';
      if (result.kind === 'reach') {
        return `${stock.symbol}: P/E سهم ${stockPe} با P/E صنعت ${sectorPe}${estimate} برابر شده است (آستانهٔ نزدیکی: ${thresholdText}).`;
      }
      if (result.kind === 'near-approach') {
        const side = result.direction === 'cheaper' ? 'کمتر (ارزان‌تر)' : 'بیشتر (گران‌تر)';
        return `${stock.symbol}: P/E سهم ${stockPe} در فاصلهٔ ${gapText} ${side} از P/E صنعت ${sectorPe}${estimate} است؛ در محدودهٔ نزدیک شدن به P/E صنعت قرار دارد (آستانه: ${thresholdText}).`;
      }
      if (result.kind === 'near-cross') {
        const relation = result.direction === 'cheaper' ? 'بالاتر (گران‌تر)' : 'پایین‌تر (ارزان‌تر)';
        return `${stock.symbol}: P/E سهم ${stockPe} کمی ${relation} از P/E صنعت ${sectorPe}${estimate} است (${gapText})؛ عبور نزدیک از P/E صنعت (آستانه: ${thresholdText}).`;
      }
      const relation = result.direction === 'cheaper' ? 'بالاتر (گران‌تر)' : 'پایین‌تر (ارزان‌تر)';
      return `${stock.symbol}: P/E سهم ${stockPe} بیش از ${gapText} ${relation} از P/E صنعت ${sectorPe}${estimate} است؛ عبور از P/E صنعت.`;
    },
  }),
  createRule({
    id: 'volume_surge_trading',
    title_fa: 'جهش حجم معاملات',
    description_fa:
      'وقتی حجم معاملات جاری (یا آخرین جلسه) حداقل به اندازهٔ آستانه از میانگین حجم روزهای معاملاتی گذشته بیشتر باشد. این قاعده در رادار نیز فیلتر قابل انتخاب است.',
    severity: 'alert',
    scopes: ['watchlist', 'radar'],
    enabledByDefault: true,
    params: ruleParams('volume_avg_days', 'volume_surge_pct'),
    radarFilter: {
      id: 'volume_surge',
      metric: 'volumeSurgePct',
      operator: 'gte',
      param: 'volume_surge_pct',
    },
    evaluate(stock, settings) {
      const threshold = Number(settings.volume_surge_pct);
      if (!positive(stock.volumeAvg) || !finite(stock.volumeSurgePct) || !finite(threshold)) return null;
      if (stock.volumeSurgePct >= threshold - EPS) {
        return {
          triggered: true,
          volume: stock.volume,
          volumeAvg: stock.volumeAvg,
          surgePct: stock.volumeSurgePct,
          avgDays: stock.volumeAvgDays,
          threshold,
        };
      }
      return null;
    },
    badge() {
      return 'جهش حجم';
    },
    message(result, stock) {
      return `${stock.symbol}: حجم معاملات ${formatVolume(result.volume)} است؛ ${formatPercent(result.surgePct, { signed: true })} بیشتر از میانگین ${result.avgDays} روزه (${formatVolume(result.volumeAvg)}).`;
    },
  }),
];

export const RULE_MAP = new Map(RULES.map((rule) => [rule.id, rule]));
export const RULE_DEFAULTS = Object.fromEntries(RULES.map((rule) => [rule.id, rule.enabledByDefault]));

export function ruleUsesParam(rule, paramKey) {
  return Array.isArray(rule.params) && rule.params.includes(paramKey);
}

function validStockNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * درصد تغییر قیمت آخرین معاملهٔ جاری نسبت به قیمت پایانی N روز معاملاتی قبل.
 * sessionCloses به‌ترتیب نزولی از نزدیک‌ترین جلسهٔ قبل چیده شده است؛
 * پس sessionCloses[days - 1] قیمت پایانی N جلسه قبل است.
 */
export function computeRadarChangePct(stock, days) {
  const count = Math.floor(Number(days));
  if (!Number.isFinite(count) || count < 1) return null;
  const closes = Array.isArray(stock?.sessionCloses) ? stock.sessionCloses : null;
  if (!closes || closes.length < count) return null;
  const pastClose = Number(closes[count - 1]);
  const latestPrice = Number(stock.priceLast) > 0 ? Number(stock.priceLast) : Number(stock.priceClose);
  if (!(latestPrice > 0) || !(pastClose > 0)) return null;
  return (latestPrice / pastClose - 1) * 100;
}

/**
 * فیلترهای رادار به‌صورت اعلانی؛ موتور رادار فقط این ورودی‌ها را پیمایش می‌کند.
 */
export const RADAR_FILTERS = [
  {
    id: 'pe_gap',
    type: 'pe_gap',
    label_fa: 'فاصلهٔ P/E از صنعت',
    description_fa: 'سهم‌هایی که P/E آن‌ها به اندازهٔ آستانه از P/E صنعت ارزان‌تر یا گران‌تر است.',
    defaults: { enabled: false, mode: 'cheaper', threshold: 20 },
    fields: [
      {
        name: 'mode',
        type: 'select',
        label_fa: 'جهت مقایسه',
        options: [
          { value: 'cheaper', label_fa: 'ارزان‌تر از صنعت' },
          { value: 'expensive', label_fa: 'گران‌تر از صنعت' },
        ],
      },
      {
        name: 'threshold',
        type: 'number',
        label_fa: 'آستانهٔ اختلاف',
        unit: '٪',
        placeholder: 'مثلاً ۲۰',
        min: 0.01,
        step: 0.5,
      },
    ],
    validate(value) {
      if (!value?.enabled) return null;
      if (!(Number(value.threshold) > 0)) return 'آستانهٔ اختلاف P/E باید عددی بزرگ‌تر از صفر باشد.';
      return null;
    },
    describe(value) {
      const direction = value.mode === 'expensive' ? 'گران‌تر' : 'ارزان‌تر';
      return `P/E ${direction} از صنعت ≥ ${formatPercent(value.threshold, { signed: false })}`;
    },
    evaluate(stock, value) {
      if (!value?.enabled) return true;
      if (!validStockNumber(stock.peGap)) return false;
      const threshold = Number(value.threshold);
      if (!Number.isFinite(threshold) || threshold <= 0) return true;
      return value.mode === 'expensive' ? stock.peGap >= threshold - EPS : stock.peGap <= -threshold + EPS;
    },
  },
  {
    id: 'volume_surge',
    type: 'number',
    label_fa: 'حداقل جهش حجم معاملات',
    description_fa: 'حجم معاملات نسبت به میانگین روزهای گذشته حداقل این درصد بیشتر باشد.',
    unit: '٪',
    defaults: { enabled: false, minPct: null },
    paramKey: 'volume_surge_pct',
    ruleId: 'volume_surge_trading',
    fields: [
      {
        name: 'minPct',
        type: 'number',
        label_fa: (state) =>
          `حداقل جهش حجم نسبت به میانگین ${formatNumber(state.settings.volume_avg_days)} روزه`,
        unit: '٪',
        placeholder: 'مثلاً ۳۰',
        min: 0,
        step: 1,
      },
    ],
    prepareDraft(value, settings) {
      if (value.minPct === null || value.minPct === undefined) {
        return { ...value, minPct: settings.volume_surge_pct };
      }
      return value;
    },
    validate(value, settings) {
      if (!value?.enabled) return null;
      const threshold = Number(value.minPct ?? settings.volume_surge_pct);
      if (!Number.isFinite(threshold) || threshold < 0) {
        return 'حداقل جهش حجم معاملات باید عددی صفر یا بزرگ‌تر باشد.';
      }
      return null;
    },
    describe(value, settings) {
      const threshold = value.minPct ?? settings.volume_surge_pct;
      return `جهش حجم ≥ ${formatPercent(threshold, { signed: false })}`;
    },
    evaluate(stock, value, settings) {
      if (!value?.enabled) return true;
      if (!validStockNumber(stock.volumeSurgePct)) return false;
      const threshold = Number(value.minPct ?? settings.volume_surge_pct);
      if (!Number.isFinite(threshold)) return true;
      return stock.volumeSurgePct >= threshold - EPS;
    },
  },
  {
    id: 'change_pct',
    type: 'range',
    label_fa: 'درصد تغییر قیمت',
    description_fa:
      'حداقل و حداکثر درصد تغییر قیمت آخرین معاملهٔ جاری نسبت به قیمت پایانی N روز معاملاتی قبل.',
    unit: '٪',
    defaults: { enabled: false, min: null, max: null, days: DEFAULT_RADAR_CHANGE_DAYS },
    fields: [
      {
        name: 'days',
        type: 'number',
        label_fa: 'تعداد روز',
        unit: 'روز',
        placeholder: 'مثلاً ۱۶',
        min: 1,
        max: 120,
        step: 1,
      },
      {
        name: 'min',
        type: 'number',
        label_fa: 'حداقل تغییر',
        unit: '٪',
        placeholder: 'بدون حداقل',
        optional: true,
        min: -100,
        step: 0.5,
      },
      {
        name: 'max',
        type: 'number',
        label_fa: 'حداکثر تغییر',
        unit: '٪',
        placeholder: 'بدون حداکثر',
        optional: true,
        min: -100,
        step: 0.5,
      },
    ],
    validate(value) {
      if (!value?.enabled) return null;
      const days = Number(value.days);
      if (!Number.isFinite(days) || days < 1 || Math.floor(days) !== days) {
        return 'تعداد روز برای فیلتر درصد تغییر قیمت باید عددی صحیح و بزرگ‌تر از صفر باشد.';
      }
      if (value.min === null && value.max === null) {
        return 'برای فیلتر تغییر قیمت، حداقل یا حداکثر را وارد کنید.';
      }
      if (value.min !== null && value.max !== null && value.min > value.max) {
        return 'حداقل درصد تغییر قیمت نمی‌تواند از حداکثر آن بیشتر باشد.';
      }
      return null;
    },
    describe(value) {
      const parts = [];
      if (Number.isFinite(value.min)) parts.push(`حداقل ${formatPercent(value.min, { signed: true })}`);
      if (Number.isFinite(value.max)) parts.push(`حداکثر ${formatPercent(value.max, { signed: true })}`);
      const days = Number(value.days);
      const daysText = Number.isFinite(days) && days >= 1 ? `${formatNumber(Math.floor(days))} روزه` : '';
      return `تغییر قیمت ${daysText}${parts.length ? `: ${parts.join(' و ')}` : ''}`;
    },
    evaluate(stock, value) {
      if (!value?.enabled) return true;
      const changePct = computeRadarChangePct(stock, value.days);
      if (!validStockNumber(changePct)) return false;
      const min =
        value.min === null || value.min === undefined || value.min === '' ? null : Number(value.min);
      const max =
        value.max === null || value.max === undefined || value.max === '' ? null : Number(value.max);
      if (min !== null && Number.isFinite(min) && changePct < min) return false;
      if (max !== null && Number.isFinite(max) && changePct > max) return false;
      return true;
    },
  },
  {
    id: 'min_value',
    type: 'number',
    label_fa: 'حداقل ارزش معاملات',
    description_fa: 'ارزش معاملات سهم (حجم × قیمت) حداقل به اندازهٔ مقدار واردشده باشد.',
    unit: 'میلیارد ریال',
    defaults: { enabled: false, minBillion: null },
    fields: [
      {
        name: 'minBillion',
        type: 'number',
        label_fa: 'حداقل ارزش معاملات',
        unit: 'میلیارد ریال',
        placeholder: 'مثلاً ۱۰۰',
        min: 0,
        step: 1,
      },
    ],
    validate(value) {
      if (!value?.enabled) return null;
      if (!(Number(value.minBillion) > 0)) return 'حداقل ارزش معاملات باید عددی بزرگ‌تر از صفر باشد.';
      return null;
    },
    describe(value) {
      return `ارزش معاملات ≥ ${formatDecimal(value.minBillion, 2)} میلیارد ریال`;
    },
    evaluate(stock, value) {
      if (!value?.enabled) return true;
      if (!validStockNumber(stock.value)) return false;
      const minimum = Number(value.minBillion);
      if (!Number.isFinite(minimum)) return true;
      return stock.value >= minimum * 1e9;
    },
  },
  {
    id: 'sector',
    type: 'sector',
    label_fa: 'صنعت',
    description_fa: 'نمایش سهم‌های یک صنعت مشخص.',
    defaults: { enabled: false, sectorCode: '' },
    fields: [
      {
        name: 'sectorCode',
        type: 'sector',
        label_fa: 'انتخاب صنعت',
        placeholder: 'انتخاب کنید…',
      },
    ],
    validate(value) {
      if (!value?.enabled) return null;
      if (!value.sectorCode) return 'برای فیلتر صنعت، یک صنعت انتخاب کنید.';
      return null;
    },
    describe(value, settings, helpers) {
      const code = String(value.sectorCode ?? '');
      return `صنعت: ${helpers?.sectorLabel ? helpers.sectorLabel(code) : code}`;
    },
    evaluate(stock, value) {
      if (!value?.enabled) return true;
      if (!value.sectorCode) return true;
      return String(stock.sectorCode ?? '') === String(value.sectorCode);
    },
  },
  {
    id: 'only_pe',
    type: 'boolean',
    label_fa: 'فقط سهم‌های دارای P/E',
    description_fa: 'سهم‌هایی که P/E مثبت و معتبر دارند.',
    defaults: { enabled: false },
    fields: [],
    describe() {
      return 'فقط دارای P/E';
    },
    evaluate(stock, value) {
      if (!value?.enabled) return true;
      return validStockNumber(stock.pe) && stock.pe > 0;
    },
  },
];

/**
 * پیش‌نویس فیلترها را از وضعیت اعمال‌شده و تنظیمات می‌سازد.
 */
export function createRadarDraft(appliedFilters, settings) {
  const draft = {};
  for (const filter of RADAR_FILTERS) {
    let value = { ...filter.defaults, ...(appliedFilters?.[filter.id] ?? {}) };
    if (typeof filter.prepareDraft === 'function') {
      value = filter.prepareDraft(value, settings);
    }
    draft[filter.id] = value;
  }
  return draft;
}

export const RADAR_FILTER_MAP = new Map(RADAR_FILTERS.map((filter) => [filter.id, filter]));

export function createDefaultRadarFilters() {
  return Object.fromEntries(RADAR_FILTERS.map((filter) => [filter.id, { ...filter.defaults }]));
}

export const RADAR_SORT_OPTIONS = [
  { id: 'symbol', label_fa: 'نماد (الفبایی)', metric: 'symbol', defaultDir: 'asc' },
  { id: 'peGap', label_fa: 'اختلاف P/E با صنعت', metric: 'peGap', defaultDir: 'asc' },
  { id: 'volumeSurge', label_fa: 'جهش حجم معاملات', metric: 'volumeSurgePct', defaultDir: 'desc' },
  { id: 'volume', label_fa: 'حجم معاملات', metric: 'volume', defaultDir: 'desc' },
  { id: 'value', label_fa: 'ارزش معاملات', metric: 'value', defaultDir: 'desc' },
  { id: 'changePct', label_fa: 'درصد تغییر قیمت', metric: 'changePct', defaultDir: 'desc' },
  { id: 'pe', label_fa: 'P/E', metric: 'pe', defaultDir: 'asc' },
];

export const RADAR_SORT_MAP = new Map(RADAR_SORT_OPTIONS.map((option) => [option.id, option]));
