import { describe, expect, it } from 'vitest';
import {
  isOrdinaryStock,
  normalizeInstrumentInfo,
  normalizeStockRow,
  pickBoard,
} from '../src/domain/normalize.js';

const baseRow = {
  insCode: '123',
  lVal18AFC: 'فولاد',
  lVal30: 'فولاد مبارکه',
  pdv: 5000,
  pcl: 4950,
  py: 4900,
  yVal: 300,
  flow: 1,
};

describe('pickBoard / board key normalization', () => {
  it('accepts both cGrValCot and cgrValCot', () => {
    expect(pickBoard({ cGrValCot: 'N1' })).toBe('N1');
    expect(pickBoard({ cgrValCot: 'N1' })).toBe('N1');
    expect(pickBoard({ CgRValCot: 'N1' })).toBe('');
    expect(pickBoard(null)).toBe('');
  });

  it('normalizeStockRow produces identical board for both spellings', () => {
    const a = normalizeStockRow({ ...baseRow, cGrValCot: 'N1' });
    const b = normalizeStockRow({ ...baseRow, cgrValCot: 'N1' });
    expect(a.board).toBe('N1');
    expect(b.board).toBe(a.board);
  });

  it('normalizeInstrumentInfo produces identical board for both spellings', () => {
    const a = normalizeInstrumentInfo({
      instrumentInfo: { insCode: '123', lVal18AFC: 'فولاد', cgrValCot: 'N1' },
    });
    const b = normalizeInstrumentInfo({
      instrumentInfo: { insCode: '123', lVal18AFC: 'فولاد', cGrValCot: 'N1' },
    });
    expect(a.board).toBe('N1');
    expect(b.board).toBe(a.board);
  });

  it('filters excluded TAL boards regardless of key spelling or case', () => {
    for (const board of ['F3', 'G3', 'U3', 'f3', ' g3 ']) {
      expect(isOrdinaryStock({ ...baseRow, cGrValCot: board })).toBe(false);
      expect(isOrdinaryStock({ ...baseRow, cgrValCot: board })).toBe(false);
    }
    expect(isOrdinaryStock({ ...baseRow, cgrValCot: 'N1' })).toBe(true);
    expect(isOrdinaryStock({ ...baseRow, cGrValCot: 'N1' })).toBe(true);
  });
});
