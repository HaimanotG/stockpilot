import { describe, expect, it } from 'vitest';
import fixture from './fixtures/anomaly.json';
import { findAnomalies } from '../src/anomaly';

describe('anomaly detection (§10.8)', () => {
  it('flags the planted sales spike and nothing else', () => {
    const flags = findAnomalies(fixture.input);
    expect(flags).toHaveLength(fixture.expected.flagCount);
    expect(flags[0].type).toBe(fixture.expected.type);
    expect(flags[0].date).toBe(fixture.expected.date);
    expect(Math.abs(flags[0].z ?? 0)).toBeGreaterThan(fixture.expected.minZ);
  });

  it('does not flag a clean weekday pattern', () => {
    const daily = fixture.input.daily.filter((day) => day.date !== '2026-12-04');
    expect(findAnomalies({ ...fixture.input, daily })).toHaveLength(0);
  });

  it('flags negative opening or current stock', () => {
    const daily = [
      { date: '2026-12-01', quantity: 1, openingStock: 5 },
      { date: '2026-12-02', quantity: 1, openingStock: -2 },
    ];
    const flags = findAnomalies({ sku: 'X', daily, currentStock: -1 });
    expect(flags.filter((flag) => flag.type === 'NEGATIVE_STOCK')).toHaveLength(2);
  });

  it('flags a stock increase that receipts do not explain', () => {
    const flags = findAnomalies({
      sku: 'X',
      daily: [
        { date: '2026-12-01', quantity: 10, openingStock: 100, receiptUnits: 0 },
        { date: '2026-12-02', quantity: 10, openingStock: 95, receiptUnits: 0 },
      ],
    });
    expect(flags.map((flag) => flag.type)).toContain('UNEXPLAINED_STOCK_JUMP');
  });

  it('accepts an explained receipt', () => {
    const flags = findAnomalies({
      sku: 'X',
      daily: [
        { date: '2026-12-01', quantity: 10, openingStock: 100 },
        { date: '2026-12-02', quantity: 10, openingStock: 120, receiptUnits: 30 },
      ],
    });
    expect(flags.map((flag) => flag.type)).not.toContain('UNEXPLAINED_STOCK_JUMP');
  });

  it('flags seven zero-sales days for an A-class SKU with stock', () => {
    const daily = Array.from({ length: 8 }, (_, index) => ({
      date: `2026-12-0${index + 1}`,
      quantity: index === 0 ? 5 : 0,
      openingStock: 20,
    }));
    const flags = findAnomalies({ sku: 'X', abcClass: 'A', daily, currentStock: 20 });
    expect(flags.map((flag) => flag.type)).toContain('ZERO_SALES_STREAK');

    expect(findAnomalies({ sku: 'X', abcClass: 'B', daily, currentStock: 20 }).map((flag) => flag.type)).not.toContain(
      'ZERO_SALES_STREAK',
    );
  });
});
