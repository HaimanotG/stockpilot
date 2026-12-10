import { describe, expect, it } from 'vitest';
import {
  CopilotPlanner,
  composeCopilotAnswer,
  detectCopilotPlan,
  type CopilotIntent,
} from '../src/copilot';
import { verifyText } from '../src/verifier';
import type { AgentStep, PlannerRequest } from '../src/types';

const SUPPLIERS = ['Polar Frozen Goods', 'Ocean Prime Seafood', 'Dairy Fields Ltd.'];

function act(tool: string, result: unknown, sequence = 1): AgentStep {
  return { sequence, phase: 'act', level: 1, status: 'ok', tool, result };
}

function request(history: AgentStep[]): PlannerRequest {
  return { goal: 'question', step: 1, tools: [], history };
}

// ---------------------------------------------------------------------------
// Intent detection
// ---------------------------------------------------------------------------

describe('detectCopilotPlan', () => {
  it('extracts a budget and plans the budget simulator', () => {
    const plan = detectCopilotPlan({ question: 'What if I only have 50,000 birr this week?' });
    expect(plan.intent).toBe('BUDGET');
    expect(plan.steps).toEqual([{ tool: 'simulate_budget', args: { budget: 50000 } }]);
  });

  it('asks for a budget instead of inventing one', () => {
    const plan = detectCopilotPlan({ question: 'What if cash is tight?' });
    expect(plan.intent).toBe('BUDGET');
    expect(plan.steps).toHaveLength(0);
    expect(plan.clarification).toMatch(/cash limit/i);
  });

  it('resolves a supplier by name and parses a numeric delay', () => {
    const plan = detectCopilotPlan({
      question: 'What if Polar Frozen Goods slips 7 days?',
      suppliers: SUPPLIERS,
    });
    expect(plan.intent).toBe('DELAY');
    expect(plan.steps).toEqual([
      { tool: 'simulate_delay', args: { supplierName: 'Polar Frozen Goods', days: 7 } },
    ]);
  });

  it('parses a written number of days', () => {
    const plan = detectCopilotPlan({
      question: 'If Ocean Prime Seafood is five days late, what happens?',
      suppliers: SUPPLIERS,
    });
    expect(plan.intent).toBe('DELAY');
    expect(plan.steps[0].args).toMatchObject({ supplierName: 'Ocean Prime Seafood', days: 5 });
  });

  it('asks which supplier when the delay question has no match', () => {
    const plan = detectCopilotPlan({ question: 'What if a supplier slips 5 days?', suppliers: SUPPLIERS });
    expect(plan.intent).toBe('DELAY');
    expect(plan.clarification).toMatch(/which supplier/i);
  });

  it('plans a SKU explanation with two read tools', () => {
    const plan = detectCopilotPlan({ question: 'Why is FRZ-0011 critical?' });
    expect(plan.intent).toBe('SKU_WHY');
    expect(plan.steps.map((step) => step.tool)).toEqual(['get_sku_detail', 'explain_sku_risk']);
  });

  it('routes price-break, anomaly, order and supplier questions', () => {
    expect(detectCopilotPlan({ question: 'Is there a price break on FRZ-0011?' }).intent).toBe(
      'PRICE_BREAK',
    );
    expect(detectCopilotPlan({ question: 'Any anomalies in the data?' }).intent).toBe('ANOMALY');
    expect(detectCopilotPlan({ question: 'Which orders are late?' }).intent).toBe('OPEN_ORDERS');
    expect(detectCopilotPlan({ question: 'Compare suppliers for FRZ-0011' }).intent).toBe('SUPPLIER');
  });

  it('uses the scorecard when only a supplier is named', () => {
    const plan = detectCopilotPlan({
      question: 'How reliable is Polar Frozen Goods?',
      suppliers: SUPPLIERS,
    });
    expect(plan.intent).toBe('SUPPLIER');
    expect(plan.steps).toEqual([
      { tool: 'get_supplier_scorecard', args: { supplierName: 'Polar Frozen Goods' } },
    ]);
  });

  it('falls back to the portfolio summary', () => {
    expect(detectCopilotPlan({ question: 'How are we doing?' }).intent).toBe('PORTFOLIO');
  });
});

describe('CopilotPlanner', () => {
  it('returns the clarification before any tool call', async () => {
    const planner = new CopilotPlanner({ question: 'What if cash is tight?' });
    const decision = await planner.next(request([]));
    expect(decision.kind).toBe('final');
    if (decision.kind === 'final') expect(decision.text).toMatch(/cash limit/i);
  });

  it('calls the planned tools in order, then composes the answer', async () => {
    const planner = new CopilotPlanner({
      question: 'Why is FRZ-0011 critical?',
    });
    const first = await planner.next(request([]));
    expect(first).toEqual({
      kind: 'call',
      call: { tool: 'get_sku_detail', args: { sku: 'FRZ-0011' } },
    });
    const second = await planner.next(request([]));
    expect(second).toEqual({
      kind: 'call',
      call: { tool: 'explain_sku_risk', args: { sku: 'FRZ-0011' } },
    });
    const history = [
      act('get_sku_detail', SKU_DETAIL),
      act('explain_sku_risk', SKU_RISK, 2),
    ];
    const final = await planner.next(request(history));
    expect(final.kind).toBe('final');
    if (final.kind === 'final') expect(final.text).toContain('FRZ-0011');
  });
});

// ---------------------------------------------------------------------------
// Every composed answer must pass numeric grounding on its own results
// ---------------------------------------------------------------------------

const BUDGET = {
  budget: 50000,
  totalCost: 49297.53,
  totalValue: 120000,
  funded: 57,
  unfundedCritical: [
    { sku: 'FRZ-0011', cost: 17.5, qty: 10 },
    { sku: 'FRZ-0023', cost: 586.08, qty: 144 },
  ],
  unfundedCriticalCost: 603.58,
};

const DELAY = {
  supplierId: 'sup-1',
  supplierName: 'Polar Frozen Goods',
  days: 7,
  affectedSkus: ['FRZ-0011', 'FRZ-0023'],
  affectedCount: 2,
  newCritical: [{ sku: 'FRZ-0011', daysOfCover: 2.44, shortfallDays: 4.56, riskAfter: 'CRITICAL' }],
  newCriticalCount: 1,
};

const SKU_DETAIL = {
  sku: 'FRZ-0011',
  name: 'Frozen Berries 300g',
  category: 'Frozen',
  risk: 'CRITICAL',
  abcClass: 'A',
  currentStock: 4,
  onOrder: 0,
  stockPosition: 4,
  velocity: 9.2,
  daysOfCover: 0.43,
  reorderPoint: 30,
  targetStock: 80,
  safetyStockUnits: 12,
  leadTimeLearnedDays: 5.2,
  leadTimePromisedDays: 5,
  censoredDays7: 1,
  suggestedQty: 76,
  orderValue: 190.12,
  supplierName: 'Polar Frozen Goods',
  reasons: ['Cover is below the learned lead time', 'Demand is rising'],
};

const SKU_RISK = {
  sku: 'FRZ-0011',
  risk: 'CRITICAL',
  reasons: ['Cover is below the learned lead time', 'Demand is rising'],
  facts: {
    daysOfCover: 0.43,
    velocity: 9.2,
    reorderPoint: 30,
    stockPosition: 4,
    leadTimeLearnedDays: 5.2,
    revenueAtRisk: 1200,
  },
};

const PRICE = {
  sku: 'FRZ-0011',
  basePrice: 2.5,
  bestTierQuantity: 120,
  bestNetBenefit: 14.4,
  options: [
    {
      tierQuantity: 120,
      unitPrice: 2.3,
      extraUnits: 20,
      netBenefit: 14.4,
      orderCost: 276,
      coverAfterDays: 18,
      recommended: true,
    },
  ],
};

const COMPARISON = {
  sku: 'FRZ-0011',
  primary: {
    supplierId: 'sup-1',
    supplierName: 'Polar Frozen Goods',
    landedCost: 2.62,
    leadTimeDays: 5.6,
    onTimeRate: 0.88,
    fillRate: 0.96,
    moq: 10,
    score: 0.91,
  },
  backup: {
    supplierId: 'sup-2',
    supplierName: 'Ocean Prime Seafood',
    landedCost: 2.81,
    leadTimeDays: 4.1,
    onTimeRate: 0.93,
    fillRate: 0.9,
    moq: 12,
    score: 0.89,
  },
  ranked: [],
};

const SCORECARD = {
  supplierId: 'sup-1',
  supplierName: 'Polar Frozen Goods',
  deliveries: 10,
  onTimeRate: 0.88,
  fillRate: 0.96,
  averageLeadDays: 5.6,
  leadVariabilityDays: 1.2,
  reliabilityScore: 0.88,
};

const ANOMALIES = {
  flagCount: 3,
  scanned: 500,
  flags: [
    { sku: 'FRZ-0011', type: 'NEGATIVE_STOCK', date: '2026-11-01', value: -2, reference: 0, detail: 'x' },
    { sku: 'FRZ-0023', type: 'STOCK_JUMP', date: '2026-11-02', value: 40, reference: 10, detail: 'y' },
  ],
};

const ORDERS = {
  openCount: 22,
  lateCount: 3,
  orders: [
    {
      poNumber: 'PO-2026-0012',
      supplierName: 'Polar Frozen Goods',
      status: 'SENT',
      expectedDelivery: '2026-12-01',
      totalValue: 980.5,
      daysLate: 8,
    },
  ],
};

const PORTFOLIO = {
  skuCount: 500,
  critical: 63,
  high: 58,
  medium: 127,
  low: 252,
  capitalRequired: 133609.04,
  inventoryValue: 296320,
  stockoutNow: 2,
  atRiskCount: 121,
  unitsToOrder: 24627,
  revenueAtRisk: 18240,
  deadStockCount: 14,
};

const CASES: Array<{ intent: CopilotIntent; tool: string; result: unknown }> = [
  { intent: 'BUDGET', tool: 'simulate_budget', result: BUDGET },
  { intent: 'DELAY', tool: 'simulate_delay', result: DELAY },
  { intent: 'SKU_WHY', tool: 'get_sku_detail', result: SKU_DETAIL },
  { intent: 'PRICE_BREAK', tool: 'find_price_breaks', result: PRICE },
  { intent: 'SUPPLIER', tool: 'compare_suppliers', result: COMPARISON },
  { intent: 'ANOMALY', tool: 'find_anomalies', result: ANOMALIES },
  { intent: 'OPEN_ORDERS', tool: 'get_open_orders', result: ORDERS },
  { intent: 'PORTFOLIO', tool: 'get_portfolio_summary', result: PORTFOLIO },
];

describe('composeCopilotAnswer grounding', () => {
  for (const testCase of CASES) {
    it(`${testCase.intent} answer contains only values from its tool result`, () => {
      const text = composeCopilotAnswer(testCase.intent, [act(testCase.tool, testCase.result)]);
      const verdict = verifyText(text, [testCase.result]);
      if (!verdict.ok) {
        throw new Error(
          `ungrounded: ${verdict.ungrounded.map((claim) => `${claim.kind}:${claim.text}`).join(', ')}`,
        );
      }
      expect(verdict.ok).toBe(true);
    });
  }

  it('composes a scorecard answer for a supplier question', () => {
    const text = composeCopilotAnswer('SUPPLIER', [
      act('get_supplier_scorecard', SCORECARD),
    ]);
    expect(text).toContain('Polar Frozen Goods');
    expect(verifyText(text, [SCORECARD]).ok).toBe(true);
  });

  it('composes a SKU answer from both the detail and the risk facts', () => {
    const text = composeCopilotAnswer('SKU_WHY', [
      act('get_sku_detail', SKU_DETAIL),
      act('explain_sku_risk', SKU_RISK, 2),
    ]);
    expect(text).toContain('Revenue at risk is 1200');
    expect(verifyText(text, [SKU_DETAIL, SKU_RISK]).ok).toBe(true);
  });
});
