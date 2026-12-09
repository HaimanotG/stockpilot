import { describe, expect, it } from 'vitest';
import { analyzePortfolio } from '../src/engine';
import { addDays } from '../src/helpers';
import type { Policy, ProductSnapshot } from '../src/types';
import fixture from './fixtures/portfolio.json';

const TODAY = fixture.asOf;
const policy: Policy = { safetyStockDays: 3, reviewPeriodDays: 7, riskHorizonDays: 14 };

const products: ProductSnapshot[] = fixture.products.map((product) => {
  const start = addDays(TODAY, -(fixture.days - 1));
  return {
    id: product.sku,
    sku: product.sku,
    name: product.name,
    category: product.category,
    unit: product.unit,
    currentStock: product.currentStock,
    onOrder: product.onOrder,
    unitCost: product.unitCost,
    unitPrice: product.unitPrice,
    packSize: product.packSize,
    moq: product.moq,
    supplier: {
      id: product.supplier.id,
      name: product.supplier.name,
      email: product.supplier.email,
      leadTimeDays: product.supplier.leadTimeDays,
      minOrderValue: product.supplier.minOrderValue,
      reliabilityScore: product.supplier.reliabilityScore,
      deliveries: product.deliveries.map((delivery) => ({
        receivedAt: TODAY,
        promisedDays: delivery.promisedDays,
        actualDays: delivery.actualDays,
        fillRate: delivery.fillRate,
      })),
    },
    sales: product.dailySales.map((quantity, index) => ({
      date: addDays(start, index),
      quantity,
      revenue: quantity * product.unitPrice,
    })),
    stockHistory: product.dailyOpeningStock.map((onHand, index) => ({
      date: addDays(start, index),
      onHand,
    })),
  };
});

const { analyses, summary } = analyzePortfolio(products, policy, TODAY);
const bySku = new Map(analyses.map((analysis) => [analysis.sku, analysis]));

describe('portfolio fixture', () => {
  it('analyzes all eight SKUs with finite numbers', () => {
    expect(analyses).toHaveLength(8);
    for (const analysis of analyses) {
      for (const value of [
        analysis.velocity,
        analysis.reorderPoint,
        analysis.targetStock,
        analysis.safetyStockUnits,
        analysis.daysOfCover,
        analysis.revenueAtRisk,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
    expect(summary.skuCount).toBe(8);
  });

  it('censors the fully stockout SKU and reuses its last uncensored rate', () => {
    const censored = bySku.get('CENSOR-01')!;
    expect(censored.censoredDays7).toBe(7);
    expect(censored.demandFlagged).toBe(true);
    expect(censored.avgDaily7).toBeCloseTo(8, 2);
    expect(censored.velocity).toBeCloseTo(0.5 * 8 + 0.3 * 8 + 0.2 * 8, 2);
  });

  it('treats the zero-demand SKU as low risk with no order', () => {
    const zero = bySku.get('DEAD-02')!;
    expect(zero.velocity).toBe(0);
    expect(zero.risk).toBe('LOW');
    expect(zero.suggestedQty).toBe(0);
    expect(zero.daysOfCover).toBeGreaterThanOrEqual(999);
  });

  it('marks the stopped seller as dead stock', () => {
    const dead = bySku.get('DEAD-01')!;
    expect(dead.deadStock).toBe(true);
    expect(dead.suggestedQty).toBe(0);
  });

  it('ignores pre-launch zeros for the new SKU', () => {
    const launched = bySku.get('NEW-01')!;
    expect(launched.avgDaily28).toBeCloseTo(5, 2);
    expect(launched.velocity).toBeCloseTo(5, 2);
  });

  it('learns longer lead times for the chronically late suppliers', () => {
    const slow = bySku.get('SLOW-01')!;
    expect(slow.leadTimeSamples).toBe(10);
    expect(slow.leadTimeLearnedDays).toBeGreaterThan(slow.leadTimePromisedDays);
    const fast = bySku.get('FAST-01')!;
    expect(fast.leadTimeLearnedDays).toBeCloseTo(2.52, 2);
    expect(fast.leadTimeLearnedDays).toBeLessThan(slow.leadTimeLearnedDays);
  });

  it('orders only the SKUs at or below their reorder point', () => {
    for (const analysis of analyses) {
      if (analysis.daysOfCover > 0 && analysis.stockPosition > analysis.reorderPoint) {
        expect(analysis.suggestedQty).toBe(0);
      }
    }
  });
});
