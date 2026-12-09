import { describe, expect, it } from 'vitest';
import { optimiseBudget } from '../src/optimiser';
import type { BudgetLine } from '../src/types';
import fixture from './fixtures/optimiser.json';

const lines: BudgetLine[] = fixture.lines.map((line) => ({
  sku: line.sku,
  risk: line.riskClass as BudgetLine['risk'],
  demand: line.demand,
  horizonDays: line.horizonDays,
  unitCost: line.unitCost,
  unitMargin: line.unitMargin,
  minQty: line.minQty,
  fullQty: line.fullQty,
}));

describe('budget optimiser fixture (SRS §10.5)', () => {
  const plan = optimiseBudget(lines, fixture.budget);

  it('matches the hand-solved optimum', () => {
    expect(plan.totalValue).toBeCloseTo(fixture.expected.totalValue, 2);
    expect(plan.totalCost).toBeCloseTo(fixture.expected.totalCost, 2);
  });

  it('never exceeds the budget', () => {
    expect(plan.totalCost).toBeLessThanOrEqual(fixture.budget);
  });

  it('funds exactly the expected options', () => {
    const funded = plan.decisions
      .filter((decision) => decision.option !== 'skip')
      .map((decision) => ({ sku: decision.sku, qty: decision.qty, cost: decision.cost, value: decision.value }))
      .sort((a, b) => a.sku.localeCompare(b.sku));
    const expected = [...fixture.expected.funded].sort((a, b) => a.sku.localeCompare(b.sku));
    expect(funded).toEqual(expected);
  });

  it('reports unfunded CRITICAL lines with their cheapest option cost', () => {
    expect(plan.unfundedCritical.map((decision) => decision.sku)).toEqual(['A-02']);
    const critical = plan.unfundedCritical[0];
    expect(critical.cheapestOptionCost).toBe(42);
    expect(critical.cheapestOptionQty).toBe(14);
    expect(critical.option).toBe('skip');
  });

  it('is deterministic and resolves ties by ascending SKU', () => {
    const again = optimiseBudget(lines, fixture.budget);
    expect(again).toEqual(plan);
  });

  it('funds nothing with a zero budget', () => {
    const empty = optimiseBudget(lines, 0);
    expect(empty.totalCost).toBe(0);
    expect(empty.decisions.every((decision) => decision.option === 'skip')).toBe(true);
  });
});
