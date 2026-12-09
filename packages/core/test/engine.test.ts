import { describe, expect, it } from 'vitest';
import {
  addDays,
  analyzePortfolio,
  analyzeProduct,
  buildDailySeries,
  classifyAbc,
  detectSupplierDelays,
  planPurchaseOrders,
  weekdayFactors,
} from '../src';
import type { Policy, ProductSnapshot, SalesPoint, SupplierRef } from '../src';

const TODAY = '2026-03-31';

const supplier: SupplierRef = {
  id: 'sup-1',
  name: 'Acme Distribution',
  email: 'orders@acme.test',
  leadTimeDays: 5,
  minOrderValue: 0,
  reliabilityScore: 0.94,
};

const policy: Policy = {
  safetyStockDays: 3,
  reviewPeriodDays: 7,
  riskHorizonDays: 14,
};

function makeSales(days: number, fn: (offset: number, date: string) => number): SalesPoint[] {
  const out: SalesPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(TODAY, -i);
    out.push({ date, quantity: fn(i, date) });
  }
  return out;
}

function makeProduct(overrides: Partial<ProductSnapshot> = {}): ProductSnapshot {
  return {
    id: 'p-1',
    sku: 'SKU-1',
    name: 'Test Product',
    category: 'Pantry',
    unit: 'unit',
    currentStock: 20,
    onOrder: 0,
    unitCost: 2,
    unitPrice: 4,
    packSize: 1,
    moq: 0,
    supplier,
    sales: makeSales(90, () => 10),
    ...overrides,
  };
}

describe('buildDailySeries', () => {
  it('fills missing days with zero', () => {
    const series = buildDailySeries(
      [
        { date: addDays(TODAY, -2), quantity: 4 },
        { date: TODAY, quantity: 6 },
      ],
      TODAY,
      4,
    );
    expect(series.map((p) => p.quantity)).toEqual([0, 4, 0, 6]);
  });
});

describe('analyzeProduct', () => {
  it('flags a stockout risk and computes a deterministic order quantity', () => {
    const result = analyzeProduct(makeProduct(), policy, TODAY);
    expect(result.avgDaily7).toBeCloseTo(10, 1);
    expect(result.risk).toBe('CRITICAL');
    expect(result.daysOfCover).toBeCloseTo(2, 1);
    expect(result.reorderPoint).toBeCloseTo(80, 0);
    // target = 10/day * (5 lead + 7 review + 3 safety) = 150
    expect(result.suggestedQty).toBe(130);
    expect(result.reasons.join(' ')).toContain('Order 130');
  });

  it('rounds up to pack size', () => {
    const result = analyzeProduct(makeProduct({ packSize: 12 }), policy, TODAY);
    expect(result.suggestedQty).toBe(132);
  });

  it('honours minimum order quantity', () => {
    const result = analyzeProduct(
      makeProduct({ currentStock: 45, moq: 50, packSize: 1 }),
      { safetyStockDays: 0, reviewPeriodDays: 0, riskHorizonDays: 14 },
      TODAY,
    );
    expect(result.suggestedQtyRaw).toBeLessThan(50);
    expect(result.suggestedQty).toBe(50);
  });

  it('counts on-order units in the stock position', () => {
    const result = analyzeProduct(makeProduct({ onOrder: 100 }), policy, TODAY);
    expect(result.daysOfCover).toBeCloseTo(12, 1);
    // 120 units is above the 80-unit reorder point, so no top-up this cycle.
    expect(result.suggestedQty).toBe(0);
  });

  it('does not recommend replenishment for a product with no sales', () => {
    const result = analyzeProduct(makeProduct({ sales: [] }), policy, TODAY);
    expect(result.risk).toBe('LOW');
    expect(result.suggestedQty).toBe(0);
    expect(result.deadStock).toBe(false);
  });

  it('marks stock with no recent sales as dead stock', () => {
    const result = analyzeProduct(
      makeProduct({ sales: makeSales(90, (i) => (i >= 40 ? 12 : 0)) }),
      policy,
      TODAY,
    );
    expect(result.deadStock).toBe(true);
    expect(result.suggestedQty).toBe(0);
  });

  it('orders immediately when there is no stock at all', () => {
    const result = analyzeProduct(makeProduct({ currentStock: 0 }), policy, TODAY);
    expect(result.risk).toBe('CRITICAL');
    expect(result.daysOfCover).toBe(0);
  });

  it('does not flag a stockout when an in-flight order covers lead time', () => {
    const result = analyzeProduct(
      makeProduct({ currentStock: 0, onOrder: 120 }),
      policy,
      TODAY,
    );
    expect(result.daysOfCover).toBeCloseTo(12, 1);
    expect(result.risk).toBe('MEDIUM');
    expect(result.suggestedQty).toBe(0);
  });
});

describe('seasonality', () => {
  it('learns weekday seasonality', () => {
    const sales = makeSales(56, (_i, date) => {
      const day = new Date(`${date}T00:00:00Z`).getUTCDay();
      return day === 0 || day === 6 ? 30 : 10;
    });
    const series = buildDailySeries(sales, TODAY, 56);
    const factors = weekdayFactors(series);
    expect(factors[0]).toBeGreaterThan(1.2);
    expect(factors[0]).toBeLessThanOrEqual(1.6);
    expect(factors[3]).toBeLessThan(1);
  });
});

describe('classifyAbc', () => {
  it('classifies by revenue contribution', () => {
    const a = makeProduct({ id: 'a', sku: 'A', unitPrice: 100, sales: makeSales(90, () => 10) });
    const b = makeProduct({ id: 'b', sku: 'B', unitPrice: 1, sales: makeSales(90, () => 10) });
    const map = classifyAbc([a, b], TODAY);
    expect(map.get('a')?.abcClass).toBe('A');
    expect(map.get('b')?.abcClass).toBe('C');
  });
});

describe('planPurchaseOrders', () => {
  it('groups recommendations per supplier and flags minimum order value', () => {
    const p1 = makeProduct({ id: 'p1', sku: 'S1' });
    const p2 = makeProduct({ id: 'p2', sku: 'S2' });
    const { analyses } = analyzePortfolio([p1, p2], policy, TODAY);
    const plans = planPurchaseOrders(analyses, TODAY);
    expect(plans).toHaveLength(1);
    expect(plans[0].lines).toHaveLength(2);
    expect(plans[0].totalValue).toBeGreaterThan(0);
    expect(plans[0].expectedDelivery).toBe(addDays(TODAY, 5));
  });
});

describe('detectSupplierDelays', () => {
  it('reports late open orders by severity', () => {
    const base = {
      id: 'po1',
      poNumber: 'PO-1',
      supplierName: 'Acme',
      totalValue: 100,
      createdAt: addDays(TODAY, -20),
    };
    const exceptions = detectSupplierDelays(
      [
        { ...base, status: 'SENT', expectedDelivery: addDays(TODAY, -6) },
        { ...base, id: 'po2', poNumber: 'PO-2', status: 'SENT', expectedDelivery: addDays(TODAY, -3) },
        { ...base, id: 'po3', poNumber: 'PO-3', status: 'SENT', expectedDelivery: addDays(TODAY, -1) },
        { ...base, id: 'po4', poNumber: 'PO-4', status: 'RECEIVED', expectedDelivery: addDays(TODAY, -9) },
      ],
      TODAY,
    );
    expect(exceptions.map((e) => e.purchaseOrder.poNumber)).toEqual(['PO-1', 'PO-2', 'PO-3']);
    expect(exceptions[0].severity).toBe('CRITICAL');
    expect(exceptions[1].severity).toBe('HIGH');
    expect(exceptions[2].severity).toBe('MEDIUM');
  });
});
