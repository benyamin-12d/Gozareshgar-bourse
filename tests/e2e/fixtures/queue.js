import { findStock, stockLimits } from './universe.js';

export function staticThresholdPayload(insCode, date) {
  const stock = findStock(insCode);
  if (!stock) return { staticThreshold: [] };
  const { maxAllowed, minAllowed } = stockLimits(stock);
  return {
    staticThreshold: [
      {
        dEven: Number(date),
        psGelStaMax: maxAllowed,
        psGelStaMin: minAllowed,
      },
    ],
  };
}

function snapshotRows({ refId, hEven, maxAllowed, minAllowed, mode }) {
  const rows = [];
  for (let level = 1; level <= 5; level += 1) {
    if (mode === 'buyQueue') {
      rows.push({
        refID: refId,
        number: level,
        hEven,
        qTitMeDem: 200_000 - (level - 1) * 20_000,
        pMeDem: maxAllowed,
        qTitMeOf: level === 1 ? 0 : 10_000,
        pMeOf: maxAllowed + 1,
      });
    } else if (mode === 'sellQueue') {
      rows.push({
        refID: refId,
        number: level,
        hEven,
        qTitMeDem: level === 1 ? 0 : 10_000,
        pMeDem: minAllowed - 1,
        qTitMeOf: 150_000 - (level - 1) * 10_000,
        pMeOf: minAllowed,
      });
    } else {
      rows.push({
        refID: refId,
        number: level,
        hEven,
        qTitMeDem: 20_000,
        pMeDem: maxAllowed - level,
        qTitMeOf: 20_000,
        pMeOf: minAllowed + level,
      });
    }
  }
  return rows;
}

/**
 * پاسخ BestLimits/{insCode}/{date}: دنبالهٔ deltaهای دفتر سفارش برای بازسازی صف.
 * برای وبملت در هر روز دو اپیزود صف خرید (با حجم‌های ۲۰۰k و ۱۸۰k) و یک دورهٔ بدون صف ساخته می‌شود.
 */
export function bestLimitsHistoryPayload(insCode, _date) {
  const stock = findStock(insCode);
  if (!stock) return { bestLimitsHistory: [] };
  const { maxAllowed, minAllowed } = stockLimits(stock);
  if (stock.queue === 'buy') {
    return {
      bestLimitsHistory: [
        ...snapshotRows({ refId: 1, hEven: 83000, maxAllowed, minAllowed, mode: 'buyQueue' }),
        ...snapshotRows({ refId: 2, hEven: 90000, maxAllowed, minAllowed, mode: 'none' }),
        ...snapshotRows({ refId: 3, hEven: 100000, maxAllowed, minAllowed, mode: 'buyQueue' }),
        ...snapshotRows({ refId: 4, hEven: 120000, maxAllowed, minAllowed, mode: 'none' }),
      ],
    };
  }
  if (stock.queue === 'sell') {
    return {
      bestLimitsHistory: [
        ...snapshotRows({ refId: 1, hEven: 83000, maxAllowed, minAllowed, mode: 'sellQueue' }),
        ...snapshotRows({ refId: 2, hEven: 90000, maxAllowed, minAllowed, mode: 'none' }),
        ...snapshotRows({ refId: 3, hEven: 100000, maxAllowed, minAllowed, mode: 'sellQueue' }),
      ],
    };
  }
  return {
    bestLimitsHistory: [
      ...snapshotRows({ refId: 1, hEven: 90000, maxAllowed, minAllowed, mode: 'none' }),
      ...snapshotRows({ refId: 2, hEven: 110000, maxAllowed, minAllowed, mode: 'none' }),
    ],
  };
}
