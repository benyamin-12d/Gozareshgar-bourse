import { findStock } from './universe.js';
import { TRADING_DATES } from './tradingDates.js';

function hashString(text) {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 100000;
  }
  return hash;
}

export function clientTypeTodayPayload(insCode) {
  const stock = findStock(insCode);
  const hash = hashString(String(insCode));
  const price = stock?.priceLast || 1000;
  const baseVolume = Math.round((stock?.volume || 1_000_000) * 0.45);
  const buyVolume = baseVolume + (hash % 1000) * 100;
  const sellVolume = baseVolume + ((hash * 3) % 1000) * 100;
  return {
    clientType: {
      buy_I_Volume: buyVolume,
      sell_I_Volume: sellVolume,
      buy_CountI: 120 + (hash % 50),
      sell_CountI: 100 + ((hash * 7) % 50),
      buy_I_Value: buyVolume * price,
      sell_I_Value: sellVolume * price,
      buy_N_Value: buyVolume * price * 0.8,
      sell_N_Value: sellVolume * price * 0.8,
    },
  };
}

export function clientTypeHistoryPayload(insCode) {
  const stock = findStock(insCode);
  const hash = hashString(String(insCode));
  const price = stock?.priceLast || 1000;
  const baseVolume = Math.max(10_000, Math.round((stock?.volume || 1_000_000) * 0.35));
  const rows = TRADING_DATES.slice(0, 25).map((date, index) => {
    const factor = 0.8 + ((hash + index * 13) % 5) * 0.1;
    const buyVolume = Math.round(baseVolume * factor);
    const sellVolume = Math.round(baseVolume * (1.7 - factor * 0.5));
    return {
      recDate: date,
      buy_I_Value: Math.round(buyVolume * price),
      buy_I_Count: 90 + ((hash + index * 3) % 60),
      buy_I_Volume: buyVolume,
      sell_I_Value: Math.round(sellVolume * price),
      sell_I_Count: 80 + ((hash + index * 5) % 60),
      sell_I_Volume: sellVolume,
      buy_N_Value: Math.round(buyVolume * price * 0.7),
      sell_N_Value: Math.round(sellVolume * price * 0.7),
    };
  });
  return { clientType: rows };
}
