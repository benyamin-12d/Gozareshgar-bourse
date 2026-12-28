import { describe, expect, it } from 'vitest';
import { normalizeClientToday } from '../src/domain/normalize.js';

describe('normalizeClientToday', () => {
  it('sets estimated=false when the API provides exact individual values', () => {
    const record = normalizeClientToday(
      {
        clientType: {
          buy_I_Volume: 1000,
          sell_I_Volume: 500,
          buy_CountI: 10,
          sell_CountI: 5,
          buy_I_Value: 2_100_000,
          sell_I_Value: 1_050_000,
        },
      },
      { insCode: '1', vwap: 2000, date: 20261223, fallbackPrice: 1900 },
    );
    expect(record.estimated).toBe(false);
    expect(record.buyIndividualValue).toBe(2_100_000);
    expect(record.sellIndividualValue).toBe(1_050_000);
  });

  it('derives missing values from volume × price and marks estimated=true', () => {
    const record = normalizeClientToday(
      {
        clientType: {
          buy_I_Volume: 1000,
          sell_I_Volume: 500,
          buy_CountI: 10,
          sell_CountI: 5,
          buy_I_Value: 0,
        },
      },
      { insCode: '1', vwap: 2000, date: 20261223, fallbackPrice: 1900 },
    );
    expect(record.estimated).toBe(true);
    expect(record.buyIndividualValue).toBe(2_000_000);
    expect(record.sellIndividualValue).toBe(1_000_000);
  });

  it('handles a missing value without any price (zero value, still flagged estimated)', () => {
    const record = normalizeClientToday(
      {
        clientType: {
          buy_I_Volume: 1000,
          sell_I_Volume: 0,
          buy_CountI: 10,
          sell_CountI: 0,
        },
      },
      { insCode: '1', date: 20261223 },
    );
    expect(record.estimated).toBe(true);
    expect(record.buyIndividualValue).toBe(0);
  });

  it('does not flag estimated when only a zero-volume side lacks a value', () => {
    const record = normalizeClientToday(
      {
        clientType: {
          buy_I_Volume: 1000,
          sell_I_Volume: 0,
          buy_CountI: 10,
          sell_CountI: 3,
          buy_I_Value: 2_000_000,
        },
      },
      { insCode: '1', vwap: 2000, date: 20261223 },
    );
    expect(record.estimated).toBe(false);
    expect(record.sellIndividualValue).toBe(0);
  });

  it('maps legal (institutional) values when present and keeps null when absent', () => {
    const withLegal = normalizeClientToday(
      {
        clientType: {
          buy_I_Volume: 1000,
          sell_I_Volume: 500,
          buy_CountI: 10,
          sell_CountI: 5,
          buy_N_Value: 9_000_000,
          sell_N_Value: 4_500_000,
        },
      },
      { insCode: '1', vwap: 2000, date: 20261223 },
    );
    expect(withLegal.buyLegalValue).toBe(9_000_000);
    expect(withLegal.sellLegalValue).toBe(4_500_000);

    const withoutLegal = normalizeClientToday(
      {
        clientType: { buy_I_Volume: 1000, sell_I_Volume: 500, buy_CountI: 10, sell_CountI: 5 },
      },
      { insCode: '1', vwap: 2000, date: 20261223 },
    );
    expect(withoutLegal.buyLegalValue).toBeNull();
    expect(withoutLegal.sellLegalValue).toBeNull();
  });
});
