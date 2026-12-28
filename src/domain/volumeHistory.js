/**
 * محاسبهٔ تاریخ‌های لازم برای میانگین حجم/تغییر N روزه.
 * فقط روزهای معاملاتی قبل از جلسهٔ مرجع (refDate) مرتب می‌شوند و اختلاف پنجرهٔ
 * ایده‌آل با روزهای ذخیره‌شده در پایگاه داده مشخص می‌شود تا فقط فایل‌های
 * جامانده دانلود شوند و یک فایل ناموفق باعث دانلود دوبارهٔ همهٔ روزها نشود.
 */
export function rankVolumeHistoryDates({
  tradingDates = [],
  refDate = null,
  targetDays = 20,
  storedDates = [],
} = {}) {
  const target = Math.max(1, Math.floor(Number(targetDays) || 0) || 20);
  const ref = Number(refDate) > 0 ? Number(refDate) : 0;
  const orderedDates = [
    ...new Set(
      (tradingDates || [])
        .map(Number)
        .filter((date) => Number.isFinite(date) && date > 0 && date < ref),
    ),
  ].sort((a, b) => b - a);
  const stored = new Set(
    (storedDates || []).map(Number).filter((date) => Number.isFinite(date) && date > 0),
  );
  const windowDates = orderedDates.slice(0, target);
  const missingWindowDates = windowDates.filter((date) => !stored.has(date));
  const storedCount = orderedDates.filter((date) => stored.has(date)).length;
  const replacementDates = orderedDates.slice(target).filter((date) => !stored.has(date));
  return {
    refDate: ref,
    targetDays: target,
    orderedDates,
    windowDates,
    missingWindowDates,
    replacementDates,
    storedCount,
  };
}
