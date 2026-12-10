import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { optimiseBudget } from '@stockpilot/core';
import { AnalysisService } from './analysis.service';
import { budgetCandidates } from './budget';

@Controller('analysis')
export class AnalysisController {
  constructor(private readonly analysis: AnalysisService) {}

  /**
   * Cash-crunch what-if (SRS §10.5, AC-5): fund the highest-value lines under a
   * budget and report every unfunded critical SKU with the cost of its cheapest
   * option. Read-only; the owner turns the scenario into drafts with one action.
   */
  @Get('budget')
  async budget(@Query('budget') raw?: string) {
    const budget = Number(raw);
    if (!Number.isFinite(budget) || budget < 0) {
      throw new BadRequestException('budget must be a non-negative number');
    }

    const portfolio = await this.analysis.getPortfolio();
    const lines = budgetCandidates(portfolio.analyses, portfolio.policy.reviewPeriodDays);
    const plan = optimiseBudget(lines, budget);
    const bySku = new Map(portfolio.analyses.map((analysis) => [analysis.sku, analysis]));

    const funded = plan.decisions.filter((decision) => decision.option !== 'skip');
    const fundedUnits = funded.reduce((total, decision) => total + decision.qty, 0);
    const criticalFunded = funded.filter((decision) => decision.risk === 'CRITICAL').length;

    return {
      budget: plan.budget,
      capitalRequired: portfolio.summary.capitalRequired,
      withinBudget: plan.totalCost <= plan.budget + 1e-6,
      totalCost: plan.totalCost,
      totalValue: plan.totalValue,
      funded: {
        count: funded.length,
        units: fundedUnits,
        value: plan.totalCost,
        critical: criticalFunded,
      },
      unfunded: {
        count: plan.unfunded.length,
        criticalCount: plan.unfundedCritical.length,
      },
      unfundedCritical: plan.unfundedCritical.map((decision) => {
        const analysis = bySku.get(decision.sku);
        return {
          sku: decision.sku,
          name: analysis?.name ?? decision.sku,
          risk: decision.risk,
          daysOfCover: analysis?.daysOfCover ?? 0,
          cheapestOptionQty: decision.cheapestOptionQty,
          cheapestOptionCost: decision.cheapestOptionCost,
        };
      }),
      generatedAt: portfolio.generatedAt,
    };
  }
}
