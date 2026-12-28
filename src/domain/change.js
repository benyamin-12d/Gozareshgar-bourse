/**
 * تغییر درصدی قیمت جاری نسبت به قیمت پایانی N روز معاملاتی قبل.
 * priorCloses به‌ترتیب نزولی از نزدیک‌ترین روز قبل چیده شده است؛
 * پس priorCloses[days - 1] قیمت پایانی N روز قبل است.
 * @param {number} latestPrice
 * @param {number[]} priorCloses
 * @param {number} days
 * @returns {number | null}
 */
export function computeChangeFromCloses(latestPrice, priorCloses, days) {
  const count = Number(days);
  if (!Number.isInteger(count) || count < 1) return null;
  const latest = Number(latestPrice);
  if (!(latest > 0)) return null;
  if (!Array.isArray(priorCloses) || priorCloses.length < count) return null;
  const past = Number(priorCloses[count - 1]);
  if (!(past > 0)) return null;
  return (latest / past - 1) * 100;
}
