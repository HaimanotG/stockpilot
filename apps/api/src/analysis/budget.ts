import type { ProductAnalysis, RiskLevel } from '@stockpilot/core';

/**
 * Shared shape of one line in the cash-constrained planner (SRS §10.5).
 * The tool layer and the HTTP budget view must agree on it, so both build
 * their lines here instead of in two places.
 */
export interface BudgetCandidate {
  sku: string;
  productId: string;
  name: string;
  risk: RiskLevel;
  /** Blended daily demand d. */
  demand: number;
  /** Planning horizon H = learned lead time + review period. */
  horizonDays: number;
  unitCost: number;
  unitMargin: number;
  /** Quantity that lifts the position to the reorder point s. */
  minQty: number;
  /** Quantity that lifts the position to the target S. */
  fullQty: number;
}

export function budgetCandidates(
  analyses: ProductAnalysis[],
  reviewPeriodDays: number,
): BudgetCandidate[] {
  return analyses
    .filter((analysis) => analysis.suggestedQty > 0)
    .map((analysis) => ({
      sku: analysis.sku,
      productId: analysis.productId,
      name: analysis.name,
      risk: analysis.risk,
      demand: analysis.velocity,
      horizonDays: analysis.leadTimeLearnedDays + reviewPeriodDays,
      unitCost: analysis.unitCost,
      unitMargin: Math.max(0, analysis.unitPrice - analysis.unitCost),
      minQty: Math.min(
        analysis.suggestedQty,
        Math.max(1, Math.ceil(analysis.reorderPoint - analysis.stockPosition)),
      ),
      fullQty: analysis.suggestedQty,
    }));
}
