import { replayBacktest, type Policy, type ProductAnalysis, type ProductSnapshot } from '@stockpilot/core';
import type { Portfolio } from '../analysis/analysis.service';

/**
 * Portfolio-level backtest headline (SRS §10.9, FR-46/FR-47).
 *
 * Every SKU is replayed over the same 90-day window under the engine's (s,S)
 * policy and under the owner's 7/14-day cover heuristic. The aggregate is a
 * sum of units and SKU-days, so a single high-volume SKU cannot dominate the
 * fill rate by being averaged as a percentage.
 */

const WINDOW_DAYS = 90;

export interface RoiTarget {
  key: string;
  label: string;
  target: string;
  actual: string;
  met: boolean;
}

export interface RoiReport {
  days: number;
  skus: number;
  demandUnits: number;
  engine: { fillRate: number; unitsSold: number; stockoutDays: number; inventoryValue: number; orders: number };
  baseline: { fillRate: number; unitsSold: number; stockoutDays: number; inventoryValue: number };
  aClass: { fillRate: number; engineSold: number; demanded: number };
  capitalFreed: number;
  revenueProtected: number;
  inventoryReduction: number;
  stockoutReduction: number;
  targets: RoiTarget[];
  meetsTargets: boolean;
  assumptions: Array<{ label: string; value: string }>;
  generatedAt: string;
}

interface Totals {
  demanded: number;
  engineSold: number;
  baselineSold: number;
  engineStockouts: number;
  baselineStockouts: number;
  engineInventory: number;
  baselineInventory: number;
  engineOrders: number;
  aDemanded: number;
  aEngineSold: number;
  revenueProtected: number;
}

export function computeRoi(portfolio: Portfolio): RoiReport {
  const { analyses, snapshots, policy } = portfolio;
  const byProduct = new Map(analyses.map((analysis) => [analysis.productId, analysis]));
  const totals: Totals = {
    demanded: 0,
    engineSold: 0,
    baselineSold: 0,
    engineStockouts: 0,
    baselineStockouts: 0,
    engineInventory: 0,
    baselineInventory: 0,
    engineOrders: 0,
    aDemanded: 0,
    aEngineSold: 0,
    revenueProtected: 0,
  };

  let skus = 0;
  for (const snapshot of snapshots) {
    const analysis = byProduct.get(snapshot.id);
    if (!analysis || snapshot.sales.length === 0) continue;

    const window = Math.min(WINDOW_DAYS, snapshot.sales.length);
    const demand = snapshot.sales.slice(-window).map((sale) => sale.quantity);
    if (demand.every((units) => units === 0)) continue;

    const report = replayBacktest({
      sku: snapshot.sku,
      demand,
      startStock: Math.max(0, snapshot.stockHistory?.[0]?.onHand ?? snapshot.currentStock),
      unitCost: snapshot.unitCost,
      unitPrice: snapshot.unitPrice,
      packSize: Math.max(1, snapshot.packSize),
      moq: Math.max(1, snapshot.moq),
      leadTimeDays: Math.max(1, Math.round(analysis.leadTimeLearnedDays)),
      sigmaLeadDays: analysis.sigmaLeadDays,
      policy: backtestPolicy(analysis, policy),
      baseline: { triggerCoverDays: 7, orderCoverDays: 14 },
    });

    skus += 1;
    totals.demanded += report.engine.unitsDemanded;
    totals.engineSold += report.engine.unitsSold;
    totals.baselineSold += report.baseline.unitsSold;
    totals.engineStockouts += report.engine.stockoutDays;
    totals.baselineStockouts += report.baseline.stockoutDays;
    totals.engineInventory += report.engine.averageInventoryValue;
    totals.baselineInventory += report.baseline.averageInventoryValue;
    totals.engineOrders += report.engine.orders.length;
    totals.revenueProtected +=
      (report.engine.unitsSold - report.baseline.unitsSold) * snapshot.unitPrice;
    if (analysis.abcClass === 'A') {
      totals.aDemanded += report.engine.unitsDemanded;
      totals.aEngineSold += report.engine.unitsSold;
    }
  }

  const engineFill = ratio(totals.engineSold, totals.demanded);
  const baselineFill = ratio(totals.baselineSold, totals.demanded);
  const aFill = ratio(totals.aEngineSold, totals.aDemanded);
  const capitalFreed = round2(totals.baselineInventory - totals.engineInventory);
  const inventoryReduction = ratio(capitalFreed, totals.baselineInventory);
  const stockoutReduction =
    totals.baselineStockouts > 0
      ? round4(1 - totals.engineStockouts / totals.baselineStockouts)
      : 0;

  const targets: RoiTarget[] = [
    {
      key: 'fill',
      label: 'Fill rate overall',
      target: '≥ 95%',
      actual: percent(engineFill),
      met: engineFill >= 0.95,
    },
    {
      key: 'a-fill',
      label: 'A-class fill rate',
      target: '≥ 98%',
      actual: percent(aFill),
      met: totals.aDemanded > 0 && aFill >= 0.98,
    },
    {
      key: 'stockouts',
      label: 'Stockout-days',
      target: '≥ 30% fewer',
      actual: `${percent(stockoutReduction)} fewer`,
      met: stockoutReduction >= 0.3,
    },
    {
      key: 'inventory',
      label: 'Average inventory value',
      target: '≥ 15% lower',
      actual: `${percent(inventoryReduction)} lower`,
      met: inventoryReduction >= 0.15 && engineFill >= baselineFill,
    },
  ];

  return {
    days: WINDOW_DAYS,
    skus,
    demandUnits: Math.round(totals.demanded),
    engine: {
      fillRate: round4(engineFill),
      unitsSold: Math.round(totals.engineSold),
      stockoutDays: totals.engineStockouts,
      inventoryValue: Math.round(totals.engineInventory),
      orders: totals.engineOrders,
    },
    baseline: {
      fillRate: round4(baselineFill),
      unitsSold: Math.round(totals.baselineSold),
      stockoutDays: totals.baselineStockouts,
      inventoryValue: Math.round(totals.baselineInventory),
    },
    aClass: {
      fillRate: round4(aFill),
      engineSold: Math.round(totals.aEngineSold),
      demanded: Math.round(totals.aDemanded),
    },
    capitalFreed,
    revenueProtected: Math.round(totals.revenueProtected),
    inventoryReduction,
    stockoutReduction,
    targets,
    meetsTargets: targets.every((target) => target.met),
    assumptions: [
      { label: 'Window', value: `${WINDOW_DAYS} days of seeded sales` },
      { label: 'Demand', value: 'Seeded sales, capped at opening stock (censored days)' },
      { label: 'Baseline', value: 'Order 14 days of demand when cover falls to 7 days; promised lead time; no safety stock' },
      {
        label: 'Engine',
        value: `(s,S) with service-level z per SKU; learned lead time; ${policy.reviewPeriodDays}-day review period`,
      },
      { label: 'Costs', value: 'Unit cost only; freight excluded from both sides' },
      { label: 'Lost sales', value: 'Stock at zero loses the day’s demand; no backorders' },
    ],
    generatedAt: portfolio.generatedAt,
  };
}

function backtestPolicy(analysis: ProductAnalysis, policy: Policy) {
  return {
    reviewPeriodDays: policy.reviewPeriodDays,
    z: analysis.serviceLevelZ,
    sigmaDemand: analysis.sigmaDailyDemand,
  };
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function percent(value: number): string {
  return `${(Math.max(0, value) * 100).toFixed(1)}%`;
}
