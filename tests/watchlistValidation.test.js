import { describe, expect, it } from 'vitest';
import {
  validateStockFormInput,
  validateWatchlistRow,
  validateWatchlistRows,
} from '../src/domain/watchlistValidation.js';

const stocksBySymbol = new Map([
  ['فولاد', { insCode: '46348559193224090', name: 'فولاد مبارکه' }],
  ['وبملت', { insCode: '77825336435751367', name: 'بانک ملت' }],
]);

function validate(overrides = {}) {
  return validateStockFormInput({
    symbolRaw: 'فولاد',
    buyRaw: '',
    saleRaw: '',
    noteRaw: '',
    peEnabled: false,
    peDirRaw: 'cheaper',
    pePctRaw: '',
    stocksBySymbol,
    stocksCount: 15,
    watchlist: [],
    draft: { id: null },
    ...overrides,
  });
}

describe('validateStockFormInput', () => {
  it('accepts a minimal stock with empty targets', () => {
    const result = validate({ symbolRaw: ' فولاد ', noteRaw: '  یادداشت  ' });
    expect(result).toMatchObject({
      ok: true,
      item: {
        id: null,
        symbol: 'فولاد',
        ins_code: '46348559193224090',
        name: 'فولاد مبارکه',
        buy_price: null,
        sale_price: null,
        note: 'یادداشت',
        pe_cond_dir: null,
        pe_cond_pct: null,
      },
    });
  });

  it('rejects empty, unknown and duplicate symbols', () => {
    expect(validate({ symbolRaw: '   ' })).toMatchObject({ ok: false, field: 'symbol' });
    expect(validate({ symbolRaw: 'ناموجود' })).toMatchObject({ ok: false, field: 'symbol' });
    expect(validate({ symbolRaw: 'ناموجود' }).message).toContain('ناموجود');
    expect(validate({ watchlist: [{ id: 1, symbol: 'فولاد' }] })).toMatchObject({
      ok: false,
      field: 'symbol',
    });
    expect(validate({ watchlist: [{ id: 1, symbol: 'فولاد' }] }).message).toContain('قبلاً');
    expect(validate({ watchlist: [{ id: 1, symbol: 'فولاد' }], draft: { id: 1 } }).ok).toBe(true);
  });

  it('allows symbols not in snapshot when stocks are not loaded yet', () => {
    const result = validate({
      symbolRaw: 'نمادجدید',
      stocksCount: 0,
      draft: { id: null, ins_code: null, name: '' },
    });
    expect(result.ok).toBe(true);
    expect(result.item.symbol).toBe('نمادجدید');
  });

  it('validates targets and P/E bounds', () => {
    expect(validate({ buyRaw: '0' })).toMatchObject({ ok: false, field: 'buy' });
    expect(validate({ buyRaw: 'abc' })).toMatchObject({ ok: false, field: 'buy' });
    expect(validate({ buyRaw: '-5' })).toMatchObject({ ok: false, field: 'buy' });
    expect(validate({ buyRaw: '۵۸۰۰', saleRaw: '6350' })).toMatchObject({
      ok: true,
      item: { buy_price: 5800, sale_price: 6350 },
    });
    expect(validate({ saleRaw: '0' })).toMatchObject({ ok: false, field: 'sale' });
    expect(validate({ peEnabled: true, peDirRaw: 'expensive', pePctRaw: '' })).toMatchObject({
      ok: false,
      field: 'pePct',
    });
    expect(validate({ peEnabled: true, pePctRaw: '0' })).toMatchObject({ ok: false, field: 'pePct' });
    expect(validate({ peEnabled: true, pePctRaw: '1001' })).toMatchObject({ ok: false, field: 'pePct' });
    expect(validate({ peEnabled: true, peDirRaw: 'expensive', pePctRaw: '10' })).toMatchObject({
      ok: true,
      item: { pe_cond_dir: 'expensive', pe_cond_pct: 10 },
    });
    expect(validate({ peEnabled: true, peDirRaw: 'unknown', pePctRaw: '25' })).toMatchObject({
      ok: true,
      item: { pe_cond_dir: 'cheaper', pe_cond_pct: 25 },
    });
    expect(validate({ peEnabled: false, peDirRaw: 'expensive', pePctRaw: '10' }).item).toMatchObject({
      pe_cond_dir: null,
      pe_cond_pct: null,
    });
  });
});

describe('validateWatchlistRow(s)', () => {
  it('validates and normalizes backup/watchlist rows', () => {
    expect(validateWatchlistRow(null).ok).toBe(false);
    expect(validateWatchlistRow({ symbol: '' }).ok).toBe(false);
    expect(validateWatchlistRow({ symbol: 'فولاد', buy_price: -1 }).ok).toBe(false);
    expect(validateWatchlistRow({ symbol: 'فولاد', pe_cond_dir: 'other' }).ok).toBe(false);
    expect(validateWatchlistRow({ symbol: 'فولاد', pe_cond_dir: 'cheaper', pe_cond_pct: 0 }).ok).toBe(false);
    expect(validateWatchlistRow({ symbol: 'فولاد', pe_cond_dir: 'cheaper', pe_cond_pct: 2000 }).ok).toBe(
      false,
    );
    const result = validateWatchlistRow({
      symbol: ' فولاد ',
      name: '  فولاد مبارکه  ',
      buy_price: '5800',
      sale_price: '',
      note: ' x ',
      pe_cond_dir: 'cheaper',
      pe_cond_pct: '10',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        symbol: 'فولاد',
        ins_code: null,
        name: 'فولاد مبارکه',
        buy_price: 5800,
        sale_price: null,
        note: 'x',
        pe_cond_dir: 'cheaper',
        pe_cond_pct: 10,
      },
    });
    expect(
      validateWatchlistRow({ symbol: 'وبملت', pe_cond_dir: null, pe_cond_pct: 10 }).value.pe_cond_pct,
    ).toBeNull();
  });

  it('deduplicates rows by normalized symbol and rejects invalid shape', () => {
    expect(validateWatchlistRows(null).ok).toBe(false);
    const rows = validateWatchlistRows([
      { symbol: 'فولاد', buy_price: 100 },
      { symbol: ' فولاد ', buy_price: 200 },
      { symbol: 'وبملت' },
    ]);
    expect(rows.ok).toBe(true);
    expect(rows.values).toHaveLength(2);
    expect(rows.values[0].buy_price).toBe(100);
    expect(validateWatchlistRows([{ symbol: '' }]).ok).toBe(false);
  });
});
