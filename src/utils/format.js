const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toEnglishDigits(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)));
}

export function normalizePersianText(value) {
  return String(value ?? '')
    .replace(/\u064A/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u06BE/g, 'ه')
    .replace(/\u200F/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSearchText(value) {
  return normalizePersianText(value)
    .replace(/[\u200C\s_-]+/g, '')
    .toLowerCase();
}

export function parseNumberInput(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value === null || value === undefined) return null;
  let text = toEnglishDigits(String(value))
    .replace(/[٬,\s\u00A0]/g, '')
    .replace(/[٫]/g, '.')
    .replace(/[−–—]/g, '-')
    .trim();
  if (text === '') return null;
  if (text.startsWith('+')) text = text.slice(1);
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) return NaN;
  const number = Number(text);
  return Number.isFinite(number) ? number : NaN;
}

export function parseOptionalNumber(value) {
  const parsed = parseNumberInput(value);
  if (parsed === null) return { value: null, valid: true };
  if (Number.isNaN(parsed)) return { value: null, valid: false };
  return { value: parsed, valid: true };
}

export function isValidNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

const numberFormatCache = new Map();
const dateTimeFormatCache = new Map();
let NumberFormatCtor = Intl.NumberFormat;
let DateTimeFormatCtor = Intl.DateTimeFormat;

/**
 * قلاب تست/تزریق برای شمارش ساخت Intl formatterها؛ بدون آرگومان به حالت پیش‌فرض برمی‌گردد.
 * @param {{NumberFormat?: typeof Intl.NumberFormat, DateTimeFormat?: typeof Intl.DateTimeFormat}} [ctors]
 */
export function setFormatIntlFactoryForTests(ctors = {}) {
  NumberFormatCtor = ctors.NumberFormat || Intl.NumberFormat;
  DateTimeFormatCtor = ctors.DateTimeFormat || Intl.DateTimeFormat;
  numberFormatCache.clear();
  dateTimeFormatCache.clear();
}

function optionsKey(locale, options = {}) {
  const entries = Object.keys(options)
    .filter((key) => options[key] !== undefined)
    .sort()
    .map((key) => `${key}:${String(options[key])}`);
  return `${locale}|${entries.join('|')}`;
}

function getNumberFormatter(locale, options) {
  const key = optionsKey(locale, options);
  let formatter = numberFormatCache.get(key);
  if (!formatter) {
    formatter = new NumberFormatCtor(locale, options);
    numberFormatCache.set(key, formatter);
  }
  return formatter;
}

function getDateTimeFormatter(locale, options) {
  const key = optionsKey(locale, options);
  let formatter = dateTimeFormatCache.get(key);
  if (!formatter) {
    formatter = new DateTimeFormatCtor(locale, options);
    dateTimeFormatCache.set(key, formatter);
  }
  return formatter;
}

function numberFormatter(options) {
  return getNumberFormatter('fa-IR', options);
}

export function formatNumber(value, { min = 0, max = 0 } = {}) {
  if (!isValidNumber(value)) return '—';
  return numberFormatter({ minimumFractionDigits: min, maximumFractionDigits: max }).format(value);
}

export function formatPrice(value) {
  if (!isValidNumber(value)) return '—';
  const decimals = Math.abs(value - Math.round(value)) > 1e-9 ? 2 : 0;
  return numberFormatter({ minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

export function formatDecimal(value, digits = 1) {
  if (!isValidNumber(value)) return '—';
  return numberFormatter({ minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);
}

export function formatSignedNumber(value, digits = 0) {
  if (!isValidNumber(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `\u2066${sign}${formatDecimal(Math.abs(value), digits)}\u2069`;
}

export function formatPercent(value, { signed = true, digits = 2 } = {}) {
  if (!isValidNumber(value)) return '—';
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : '';
  return `\u2066${sign}${numberFormatter({ minimumFractionDigits: 0, maximumFractionDigits: digits }).format(Math.abs(value))}٪\u2069`;
}

export function formatCompact(value, digits = 1) {
  if (!isValidNumber(value)) return '—';
  const absolute = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  const units = [
    { threshold: 1e12, divisor: 1e12, label: 'هزار میلیارد' },
    { threshold: 1e9, divisor: 1e9, label: 'میلیارد' },
    { threshold: 1e6, divisor: 1e6, label: 'میلیون' },
    { threshold: 1e3, divisor: 1e3, label: 'هزار' },
  ];
  for (const unit of units) {
    if (absolute >= unit.threshold) {
      const scaled = absolute / unit.divisor;
      const scaledDigits = scaled >= 100 ? 0 : digits;
      return `${sign}${formatDecimal(scaled, scaledDigits)} ${unit.label}`;
    }
  }
  return `${sign}${formatNumber(absolute)}`;
}

export function formatVolume(value) {
  if (!isValidNumber(value)) return '—';
  return `${formatCompact(value)} سهم`;
}

export function formatRial(value, { compact = true } = {}) {
  if (!isValidNumber(value)) return '—';
  return compact ? `${formatCompact(value)} ریال` : `${formatPrice(value)} ریال`;
}

export function formatJalaliDate(dateInput, { weekday = true } = {}) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';
  /** @type {Intl.DateTimeFormatOptions} */
  const options = {
    calendar: 'persian',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Tehran',
  };
  if (weekday) options.weekday = 'long';
  return getDateTimeFormatter('fa-IR-u-ca-persian', options).format(date);
}

function formatTehranTime(dateInput, { seconds = true } = {}) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';
  return getDateTimeFormatter('fa-IR', {
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    hour12: false,
    timeZone: 'Asia/Tehran',
  }).format(date);
}

export function formatDateTimeFa(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '—';
  const day = getDateTimeFormatter('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Tehran',
  }).format(date);
  return `${day}، ${formatTehranTime(date, { seconds: false })}`;
}

export function formatTradeDate(compactDate) {
  const text = String(compactDate ?? '').replace(/\D/g, '');
  if (text.length !== 8) return '—';
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (Number.isNaN(date.getTime())) return '—';
  return getDateTimeFormatter('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

export function comparePersian(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'fa');
}
