export const REFERENCE_DATE = 20261223;
export const PREVIOUS_DATE = 20261222;

function compactFromUtc(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return Number(`${y}${m}${d}`);
}

function isTradingWeekday(date) {
  const day = date.getUTCDay();
  return day !== 4 && day !== 5; // Thursday(4) and Friday(5) are weekend in Tehran
}

/**
 * تاریخ‌های معاملاتی نزولی (جدیدترین اول) با پایان ۲۰۲۶۱۲۲۳.
 * تعطیلات رسمی شبیه‌سازی نشده‌اند؛ فقط پنجشنبه/جمعه حذف شده است.
 */
export function buildTradingDates(count = 130, endDate = REFERENCE_DATE) {
  const end = String(endDate);
  const cursor = new Date(
    Date.UTC(Number(end.slice(0, 4)), Number(end.slice(4, 6)) - 1, Number(end.slice(6, 8))),
  );
  const dates = [];
  while (dates.length < count) {
    if (isTradingWeekday(cursor)) dates.push(compactFromUtc(cursor));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates;
}

export const TRADING_DATES = buildTradingDates();

export function tradingDateIndex(date) {
  return TRADING_DATES.indexOf(Number(date));
}

export function indexHistoryPayload() {
  return {
    indexB2: TRADING_DATES.map((date, index) => ({
      dEven: date,
      xDrNivJIdx004: 2_500_000 - index * 1000,
      xVarIdxJRfV: 100,
    })),
  };
}
