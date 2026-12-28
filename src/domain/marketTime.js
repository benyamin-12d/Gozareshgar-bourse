import { normalizePersianText } from '../utils/format.js';

export const TEHRAN_TZ = 'Asia/Tehran';
export const MARKET_OPEN_MINUTES = 9 * 60;
export const MARKET_CLOSE_MINUTES = 12 * 60 + 30;
export const DAILY_HISTORY_PUBLISH_MINUTES = 16 * 60 + 30;

const WEEKDAY_INDEX = { Sat: 0, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6 };

export function getTehranParts(dateInput = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: TEHRAN_TZ,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]));
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute,
    second,
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 6,
    minutesOfDay: hour * 60 + minute,
    compact: `${parts.year}${parts.month}${parts.day}`,
    dayKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

export function getTehranCompact(dateInput = new Date()) {
  return getTehranParts(dateInput).compact;
}

export function getTehranDayKey(dateInput = new Date()) {
  return getTehranParts(dateInput).dayKey;
}

export function isSameTehranDay(dateInput, reference = new Date()) {
  if (!dateInput) return false;
  return getTehranDayKey(dateInput) === getTehranDayKey(reference);
}

/**
 * ساعت بازار: شنبه تا چهارشنبه ۰۹:۰۰ تا ۱۲:۳۰ به وقت تهران.
 * تعطیلات رسمی هاردکد نمی‌شوند؛ دادهٔ آخرین جلسه از API خوانده می‌شود.
 */
export function getMarketStatus(dateInput = new Date()) {
  const parts = getTehranParts(dateInput);
  const isTradingDay = parts.weekday >= 0 && parts.weekday <= 4;
  if (!isTradingDay) {
    return {
      code: 'closed',
      label: 'بسته',
      isOpen: false,
      isPreOpen: false,
      isTradingDay: false,
      reason: 'امروز روز معاملاتی نیست',
    };
  }
  if (parts.minutesOfDay < MARKET_OPEN_MINUTES) {
    return {
      code: 'pre',
      label: 'پیش از بازگشایی',
      isOpen: false,
      isPreOpen: true,
      isTradingDay: true,
      reason: 'بازار هنوز باز نشده است',
    };
  }
  if (parts.minutesOfDay < MARKET_CLOSE_MINUTES) {
    return {
      code: 'open',
      label: 'باز',
      isOpen: true,
      isPreOpen: false,
      isTradingDay: true,
      reason: 'ساعات معاملاتی',
    };
  }
  return {
    code: 'closed',
    label: 'بسته',
    isOpen: false,
    isPreOpen: false,
    isTradingDay: true,
    reason: 'ساعات معاملاتی پایان یافته است',
  };
}

/**
 * آیا درخواست فایل رسمی روزانه (GetInstrmentsHistoryInDay) برای این تاریخ مجاز است؟
 * فایل امروز فقط بعد از جلسه و در پنجرهٔ انتشار عصرگاهی روی CDN موجود می‌شود؛
 * درخواست زودهنگام برای امروز پاسخ 502 بدون هدر CORS می‌گیرد.
 * تاریخ‌های گذشته آزادند، تاریخ‌های آینده هرگز درخواست نمی‌شوند.
 */
export function canRequestDailyHistory(date, { now = new Date(), marketOpen = false } = {}) {
  const target = Number(date);
  if (!(target > 0)) return false;
  const parts = getTehranParts(now);
  const today = Number(parts.compact);
  if (target < today) return true;
  if (target > today) return false;
  if (marketOpen) return false;
  return parts.minutesOfDay >= DAILY_HISTORY_PUBLISH_MINUTES;
}

export function getNextMarketOpen(dateInput = new Date()) {
  const parts = getTehranParts(dateInput);
  const result = new Date(dateInput);
  const dayOffset = parts.weekday === 6 || parts.weekday === 5 ? 0 : 0;
  void dayOffset;
  result.setTime(result.getTime() + 60 * 1000);
  return result;
}

/**
 * تشخیص وضعیت بازار از متن وضعیت سرور (marketStateTitle).
 * اگر متن ناشناخته باشد null برمی‌گرداند تا از ساعت محلی به‌عنوان fallback استفاده شود.
 */
export function classifyMarketStateTitle(rawTitle) {
  const text = normalizePersianText(rawTitle ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (/(پیش|قبل).{0,12}(بازگشایی|گشایش)|پیش‌?گشایش|آماده.{0,10}بازگشایی|مقدماتی/.test(text)) {
    return {
      code: 'pre',
      label: 'پیش از بازگشایی',
      isOpen: false,
      isPreOpen: true,
      isTradingDay: true,
      reason: 'اعلام سرور: پیش از بازگشایی',
    };
  }
  if (/(بسته|پایان|تمام|پس از|تعطیل|غیرفعال|غیر فعال|متوقف|عدم معامله)/.test(text)) {
    return {
      code: 'closed',
      label: 'بسته',
      isOpen: false,
      isPreOpen: false,
      isTradingDay: true,
      reason: 'اعلام سرور: بازار بسته است',
    };
  }
  if (
    /(^|[\s،,])باز([\s،,.]|$)/.test(text) ||
    /در حال معامل|معاملات.{0,8}(پیوسته|فعال|جاری)|پیوسته/.test(text)
  ) {
    return {
      code: 'open',
      label: 'باز',
      isOpen: true,
      isPreOpen: false,
      isTradingDay: true,
      reason: 'اعلام سرور: بازار باز است',
    };
  }
  return null;
}

/**
 * وضعیت بازار با اولویت اعلام سرور؛ در نبود متن معتبر، ساعت محلی fallback است.
 */
export function resolveMarketStatus({ overview = null, now = new Date() } = {}) {
  const server = classifyMarketStateTitle(overview?.marketStateTitle);
  const updatedAt = overview?.updatedAt || new Date().toISOString();
  if (server) {
    return {
      ...server,
      source: 'server',
      updatedAt,
      tradeDate: overview?.tradeDate ? Number(overview.tradeDate) : null,
    };
  }
  const local = getMarketStatus(now);
  return {
    ...local,
    source: 'local',
    updatedAt: new Date().toISOString(),
    tradeDate: overview?.tradeDate ? Number(overview.tradeDate) : null,
  };
}
