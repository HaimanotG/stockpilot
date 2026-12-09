import { describe, expect, it } from 'vitest';
import suppliers from './fixtures/suppliers.json';
import { landedUnitCost, rankSuppliers, ratesFromDeliveries, smoothRate } from '../src/suppliers';

describe('supplier choice (§10.6)', () => {
  it('ranks the fixture candidates with the hand-computed scores', () => {
    const choice = rankSuppliers(suppliers.candidates, suppliers.quantity);
    expect(choice.ranked.map((supplier) => supplier.supplierId)).toEqual(['SUP-A', 'SUP-C', 'SUP-B']);
    expect(choice.primary?.supplierId).toBe(suppliers.expected.primaryId);
    expect(choice.backup?.supplierId).toBe(suppliers.expected.backupId);
    for (const ranked of choice.ranked) {
      expect(ranked.score).toBe(
        suppliers.expected.scores[ranked.supplierId as keyof typeof suppliers.expected.scores],
      );
    }
  });

  it('scores all-equal candidates 1 on price and time', () => {
    const candidate = (id: string, cost: number, lead: number) => ({
      supplierId: id,
      supplierName: id,
      unitCost: cost,
      landedCost: cost,
      leadTimeDays: lead,
      onTimeRate: 1,
      fillRate: 1,
      moq: 0,
    });
    const choice = rankSuppliers([candidate('A', 4, 3), candidate('B', 4, 3)]);
    expect(choice.ranked.map((supplier) => supplier.score)).toEqual([1, 1]);
    expect(choice.primary?.supplierId).toBe('A');
  });

  it('excludes a supplier whose MOQ is above the quantity', () => {
    const choice = rankSuppliers(suppliers.candidates, 10);
    expect(choice.ranked).toHaveLength(0);
    expect(choice.primary).toBeNull();
  });

  it('smooths rates as (successes + 1) / (trials + 2)', () => {
    expect(smoothRate(0, 0)).toBe(0.5);
    expect(smoothRate(8, 10)).toBe(0.75);
    expect(smoothRate(10, 10)).toBe(0.9167);
  });

  it('computes on-time and fill rates from the last ten deliveries', () => {
    const rates = ratesFromDeliveries([
      { receivedAt: '2026-01-01', promisedDays: 5, actualDays: 5, fillRate: 1 },
      { receivedAt: '2026-01-02', promisedDays: 5, actualDays: 7, fillRate: 0.5 },
    ]);
    expect(rates.samples).toBe(2);
    expect(rates.onTimeRate).toBe(0.5);
    expect(rates.fillRate).toBe(0.5);
  });

  it('allocates freight per unit', () => {
    expect(landedUnitCost(10, 50, 100)).toBe(10.5);
    expect(landedUnitCost(10, 0, 0)).toBe(10);
  });
});
