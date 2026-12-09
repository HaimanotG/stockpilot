import { describe, expect, it } from 'vitest';
import {
  addDays,
  analyzePortfolio,
  analyzeProduct,
  buildDailySeries,
  classifyAbc,
  computeDemand,
  detectSupplierDelays,
  planPurchaseOrders,
  weekdayFactors,
} from '../src';
import type {
  DeliveryObservation,
  Policy,
  ProductSnapshot,
  SalesPoint,
  StockPoint,
  SupplierRef,
} from '../src';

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

function makeStock(days: number, fn: (offset: number) => number): StockPoint[] {
  const out: StockPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push({ date: addDays(TODAY, -i), onHand: fn(i) });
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
    stockHistory: makeStock(90, () => 100),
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

describe('analyzeProduct (v1.2 rules)', () => {
  it('uses the censored blend for d, safety stock and the reorder point', () => {
    const result = analyzeProduct(makeProduct(), policy, TODAY);
    expect(result.avgDaily7).toBeCloseTo(10, 1);
    // No deliveries: L̂ = 5, σ_L = 1.25, σ_d = 0. Class C → z = 1.28.
    // SS = 1.28 · sqrt(5·0 + 100·1.5625) = 16
    expect(result.safetyStockUnits).toBeCloseTo(16, 2);
    expect(result.safetyStockMethod).toBe('z');
    expect(result.serviceLevelZ).toBe(1.28);
    expect(result.reorderPoint).toBeCloseTo(66, 2);
    expect(result.targetStock).toBeCloseTo(136, 2);
    expect(result.risk).toBe('CRITICAL');
    expect(result.daysOfCover).toBeCloseTo(2, 1);
    expect(result.suggestedQty).toBe(116);
    expect(result.reasons.join(' ')).toContain('Order 116');
  });

  it('rounds up to pack size', () => {
    const result = analyzeProduct(makeProduct({ packSize: 12 }), policy, TODAY);
    expect(result.suggestedQty).toBe(120);
  });

  it('honours minimum order quantity', () => {
    const result = analyzeProduct(
      makeProduct({ currentStock: 66, moq: 50, packSize: 1 }),
      { ...policy, reviewPeriodDays: 1 },
      TODAY,
    );
    expect(result.suggestedQtyRaw).toBeLessThan(50);
    expect(result.suggestedQty).toBe(50);
  });

  it('counts on-order units in the stock position', () => {
    const result = analyzeProduct(makeProduct({ onOrder: 100 }), policy, TODAY);
    expect(result.daysOfCover).toBeCloseTo(12, 1);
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
    expect(result.suggestedQty).toBeGreaterThan(0);
  });

  it('does not flag a stockout when an in-flight order covers lead time', () => {
    const result = analyzeProduct(makeProduct({ currentStock: 0, onOrder: 120 }), policy, TODAY);
    expect(result.daysOfCover).toBeCloseTo(12, 1);
    expect(result.risk).toBe('MEDIUM');
    expect(result.suggestedQty).toBe(0);
  });

  it('uses the last uncensored rate when the 7-day window is fully censored', () => {
    const product = makeProduct({
      sales: makeSales(90, (i) => (i >= 7 ? 10 : 0)),
      stockHistory: makeStock(90, (i) => (i < 7 ? 0 : 100)),
    });
    const demand = computeDemand(product.sales, product.stockHistory, TODAY);
    expect(demand.censoredDays7).toBe(7);
    expect(demand.fullyCensored7).toBe(true);
    expect(demand.flagged).toBe(true);
    expect(demand.avg7).toBeCloseTo(10, 2);
    expect(demand.d).toBeCloseTo(10, 2);

    const result = analyzeProduct(product, policy, TODAY);
    expect(result.demandFlagged).toBe(true);
    expect(result.reasons.join(' ')).toContain('censored');
  });

  it('marks censoring unavailable when no stock history is supplied', () => {
    const result = analyzeProduct(
      makeProduct({ stockHistory: undefined }),
      policy,
      TODAY,
    );
    expect(result.censoringAvailable).toBe(false);
    expect(result.reasons.join(' ')).toContain('opening-stock history');
  });

  it('learns the lead time from deliveries and drops σ when three exist', () => {
    const deliveries: DeliveryObservation[] = [7, 7, 7].map((actualDays, index) => ({
      receivedAt: addDays(TODAY, -30 + index * 5),
      promisedDays: 5,
      actualDays,
      fillRate: 1,
    }));
    const result = analyzeProduct(
      makeProduct({ supplier: { ...supplier, deliveries } }),
      policy,
      TODAY,
    );
    // 5 → 5.6 → 6.02 → 6.314
    expect(result.leadTimePromisedDays).toBe(5);
    expect(result.leadTimeLearnedDays).toBeCloseTo(6.31, 2);
    expect(result.sigmaLeadDays).toBe(0);
    expect(result.leadTimeSamples).toBe(3);
    expect(result.safetyStockUnits).toBe(0);
  });

  it('applies the ABC service level to the safety stock', () => {
    const a = analyzeProduct(makeProduct(), policy, TODAY, { abcClass: 'A', revenueShare: 0.5 });
    const c = analyzeProduct(makeProduct(), policy, TODAY, { abcClass: 'C', revenueShare: 0.01 });
    expect(a.serviceLevelZ).toBe(2.05);
    expect(c.serviceLevelZ).toBe(1.28);
    expect(a.safetyStockUnits).toBeGreaterThan(c.safetyStockUnits);
    expect(a.reorderPoint).toBeGreaterThan(c.reorderPoint);
  });
});

describe('demand censoring properties', () => {
  it('never lets a zero-opening-stock day contribute to an average', () => {
    const sales = makeSales(28, () => 10);
    const stock = makeStock(28, (i) => (i === 0 ? 0 : 50));
    const demand = computeDemand(sales, stock, TODAY);
    // Last day sold 10 but began at zero: it is excluded, not counted as 10.
    expect(demand.censoredDays7).toBe(1);
    expect(demand.avg7).toBeCloseTo(10, 2);
    expect(demand.avg14).toBeCloseTo(10, 2);
  });

  it('is unaffected by stock history when every day is open', () => {
    const sales = makeSales(28, (i) => (i % 7) + 1);
    const withStock = computeDemand(sales, makeStock(28, () => 50), TODAY);
    const without = computeDemand(sales, undefined, TODAY);
    expect(withStock.d).toBeCloseTo(without.d, 6);
    expect(without.censoringAvailable).toBe(false);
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

  it('plans delivery from the learned lead time, not the promise', () => {
    const deliveries: DeliveryObservation[] = [8, 8, 8].map((actualDays, index) => ({
      receivedAt: addDays(TODAY, -20 + index * 5),
      promisedDays: 5,
      actualDays,
      fillRate: 1,
    }));
    const product = makeProduct({ supplier: { ...supplier, deliveries } });
    const { analyses } = analyzePortfolio([product], policy, TODAY);
    expect(analyses[0].leadTimeLearnedDays).toBeGreaterThan(5);
    const plans = planPurchaseOrders(analyses, TODAY);
    expect(plans[0].expectedDelivery).toBe(
      addDays(TODAY, Math.ceil(analyses[0].leadTimeLearnedDays)),
    );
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

describe('determinism', () => {
  it('produces identical output for identical input', () => {
    const products = [
      makeProduct({ id: 'p1', sku: 'S1' }),
      makeProduct({ id: 'p2', sku: 'S2', currentStock: 400 }),
    ];
    const a = analyzePortfolio(products, policy, TODAY);
    const b = analyzePortfolio(products, policy, TODAY);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(a.analyses.every((row) => row.urgencyScore >= 0 && row.urgencyScore <= 100)).toBe(true);
  });

  it('never recommends a quantity that is not a pack multiple', () => {
    const products = Array.from({ length: 20 }, (_, index) =>
      makeProduct({
        id: `p${index}`,
        sku: `S${index}`,
        packSize: 6,
        currentStock: index * 13,
      }),
    );
    const { analyses } = analyzePortfolio(products, policy, TODAY);
    for (const analysis of analyses) {
      expect(analysis.suggestedQty % 6).toBe(0);
    }
  });
});

// Fixture-backed checks live in demand.test.ts, optimiser.test.ts and
// backtest.test.ts so the numbers stay readable next to their source.
