import { describe, expect, it } from 'vitest';
import { replayBacktest } from '../src/backtest';
import type { BacktestInput } from '../src/types';
import fixture from './fixtures/backtest.json';

const input: BacktestInput = {
  sku: fixture.product.sku,
  demand: new Array(fixture.days).fill(fixture.product.demandPerDay),
  startStock: fixture.product.startStock,
  unitCost: fixture.product.unitCost,
  unitPrice: fixture.product.unitPrice,
  packSize: fixture.product.packSize,
  moq: fixture.product.moq,
  leadTimeDays: fixture.product.leadTimeDays,
  sigmaLeadDays: fixture.product.sigmaLeadDays,
  policy: {
    reviewPeriodDays: fixture.policy.reviewPeriodDays,
    z: fixture.policy.z,
    sigmaDemand: fixture.policy.sigmaDemand,
  },
  baseline: fixture.baseline,
};

describe('backtest fixture (SRS §10.9)', () => {
  const report = replayBacktest(input);

  it('replays the (s, S) policy at the hand-computed inventory value', () => {
    expect(report.engine.averageInventoryValue).toBeCloseTo(
      fixture.expected.engine.averageInventoryValue,
      2,
    );
    expect(report.engine.fillRate).toBeCloseTo(fixture.expected.engine.fillRate, 4);
    expect(report.engine.stockoutDays).toBe(fixture.expected.engine.stockoutDays);
    expect(report.engine.orders).toEqual(fixture.expected.engine.orders);
  });

  it('replays the baseline heuristic at the hand-computed inventory value', () => {
    expect(report.baseline.averageInventoryValue).toBeCloseTo(
      fixture.expected.baseline.averageInventoryValue,
      2,
    );
    expect(report.baseline.fillRate).toBeCloseTo(fixture.expected.baseline.fillRate, 4);
    expect(report.baseline.stockoutDays).toBe(fixture.expected.baseline.stockoutDays);
    expect(report.baseline.orders).toEqual(fixture.expected.baseline.orders);
  });

  it('reports the freed capital and protected revenue', () => {
    expect(report.capitalFreed).toBeCloseTo(fixture.expected.capitalFreed, 2);
    expect(report.revenueProtected).toBeCloseTo(fixture.expected.revenueProtected, 2);
    expect(report.baseline.unitsSold).toBe(report.engine.unitsSold);
  });
});
