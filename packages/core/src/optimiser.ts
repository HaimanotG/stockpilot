import type { BudgetDecision, BudgetLine, BudgetPlan, RiskLevel } from './types';
import { round2 } from './helpers';

/**
 * Budget-constrained replenishment (SRS §10.5).
 *
 * Each line offers three options — skip, lift to the reorder point s, or lift to
 * the target S. The value of buying q units is
 *
 *   v(q) = margin · min(q, d·H) · riskWeight
 *
 * and this is a multiple-choice knapsack: maximise total value subject to
 * Σ q·unitCost ≤ budget. It is solved exactly by dynamic programming on a
 * budget grid, with ties resolved by ascending SKU (and by preferring to skip),
 * so the same input always produces the same plan.
 */

const RISK_WEIGHT: Record<RiskLevel, number> = {
  CRITICAL: 1.0,
  HIGH: 0.7,
  MEDIUM: 0.4,
  LOW: 0.1,
};

interface Option {
  kind: 'skip' | 'min' | 'full';
  qty: number;
  cost: number;
  value: number;
  /** Budget-grid units the option consumes. */
  units: number;
}

const EPSILON = 1e-9;

export function optimiseBudget(lines: BudgetLine[], budget: number): BudgetPlan {
  const safeBudget = Math.max(0, Number.isFinite(budget) ? budget : 0);
  const gridStep = Math.max(1, Math.ceil(safeBudget / 2000));
  const capacity = Math.floor(safeBudget / gridStep);

  // Ascending SKU is the documented tie-break order.
  const sorted = [...lines].sort((a, b) => a.sku.localeCompare(b.sku));

  const optionsByLine: Option[][] = sorted.map((line) => {
    const horizon = Math.max(0, line.horizonDays);
    const riskWeight = RISK_WEIGHT[line.risk] ?? 0;
    const valueOf = (qty: number) =>
      round2(line.unitMargin * Math.min(Math.max(0, qty), Math.max(0, line.demand) * horizon) * riskWeight);
    const make = (kind: Option['kind'], qty: number): Option => {
      const safeQty = Math.max(0, Math.round(qty));
      const cost = round2(safeQty * line.unitCost);
      return {
        kind,
        qty: safeQty,
        cost,
        value: valueOf(safeQty),
        units: Math.ceil(cost / gridStep),
      };
    };
    const options: Option[] = [make('skip', 0)];
    const min = make('min', line.minQty);
    if (min.qty > 0) options.push(min);
    const full = make('full', line.fullQty);
    if (full.qty > 0 && full.qty !== min.qty) options.push(full);
    return options;
  });

  // dp[i][cap] = best value using lines 0..i-1 within a grid capacity.
  // Every capacity starts at zero, so dp is "at most cap", not "exactly cap".
  const none = Number.NEGATIVE_INFINITY;
  const dp: number[][] = [new Array(capacity + 1).fill(0)];

  for (let line = 0; line < sorted.length; line++) {
    const previous = dp[line];
    const next = new Array(capacity + 1).fill(none);
    for (let cap = 0; cap <= capacity; cap++) {
      let best = previous[cap]; // skip
      for (const option of optionsByLine[line]) {
        if (option.kind === 'skip') continue;
        if (option.units > cap) continue;
        const candidate = previous[cap - option.units] + option.value;
        if (candidate > best + EPSILON) best = candidate;
      }
      next[cap] = best;
    }
    dp.push(next);
  }

  // Backtrack from the full capacity; skipping is preferred on ties.
  const decisions: BudgetDecision[] = [];
  let cap = capacity;
  for (let line = sorted.length - 1; line >= 0; line--) {
    const options = optionsByLine[line];
    const target = dp[line + 1][cap];
    let chosen = options[0];
    for (const option of options) {
      const units = option.kind === 'skip' ? 0 : option.units;
      if (units > cap) continue;
      const prior = dp[line][cap - units];
      if (prior === none) continue;
      if (Math.abs(prior + option.value - target) <= EPSILON) {
        chosen = option;
        break;
      }
    }
    const def = sorted[line];
    const cheapestQty = Math.max(0, Math.round(def.minQty));
    decisions.push({
      sku: def.sku,
      risk: def.risk,
      option: chosen.kind,
      qty: chosen.qty,
      cost: chosen.cost,
      value: chosen.value,
      cheapestOptionCost: round2(cheapestQty * def.unitCost),
      cheapestOptionQty: cheapestQty,
    });
    cap = Math.max(0, cap - (chosen.kind === 'skip' ? 0 : chosen.units));
  }

  decisions.sort((a, b) => a.sku.localeCompare(b.sku));
  const unfunded = decisions.filter((decision) => decision.option === 'skip');
  const totalCost = round2(decisions.reduce((total, decision) => total + decision.cost, 0));
  const totalValue = round2(decisions.reduce((total, decision) => total + decision.value, 0));

  return {
    budget: round2(safeBudget),
    gridStep,
    totalCost,
    totalValue,
    decisions,
    unfunded,
    unfundedCritical: unfunded.filter((decision) => decision.risk === 'CRITICAL'),
  };
}
