import type {
  AbcClass,
  Confidence,
  DeliveryException,
  ForecastResult,
  Policy,
  PortfolioSummary,
  ProductAnalysis,
  ProductSnapshot,
  PurchaseOrderRef,
  RiskLevel,
  SalesPoint,
  SupplierOrderPlan,
} from './types';
import { computeDemand } from './demand';
import { learnLeadTime } from './lead-time';
import {
  addDays,
  clamp,
  diffDays,
  mean,
  round2,
  round4,
  roundUpToPack,
  stddev,
  sum,
  weekdayOf,
} from './helpers';

export * from './helpers';

const INFINITE_COVER = 999;
const EPSILON = 0.01;

/**
 * Service level by ABC class (SRS §10.3).
 * A 98%, B 95%, C 90%.
 */
export const SERVICE_LEVEL_Z: Record<AbcClass, number> = { A: 2.05, B: 1.65, C: 1.28 };

/** Urgency weights (SRS §10.4). */
export const RISK_WEIGHT: Record<RiskLevel, number> = {
  CRITICAL: 1,
  HIGH: 0.7,
  MEDIUM: 0.4,
  LOW: 0,
};

export const ABC_WEIGHT: Record<AbcClass, number> = { A: 1, B: 0.6, C: 0.3 };

// ---------------------------------------------------------------------------
// Series construction
// ---------------------------------------------------------------------------

export interface DailyPoint {
  date: string;
  quantity: number;
}

/**
 * Expands sparse sales rows into a dense daily series ending on `endDate`
 * (inclusive). Missing days are genuine zero-sales days.
 */
export function buildDailySeries(
  sales: SalesPoint[],
  endDate: string,
  windowDays: number,
): DailyPoint[] {
  const byDate = new Map<string, number>();
  for (const point of sales) {
    const key = point.date.slice(0, 10);
    byDate.set(key, (byDate.get(key) ?? 0) + (Number.isFinite(point.quantity) ? point.quantity : 0));
  }
  const series: DailyPoint[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    const date = addDays(endDate, -i);
    series.push({ date, quantity: byDate.get(date) ?? 0 });
  }
  return series;
}

/** How many days of real history exist, capped at `cap`. */
export function historyLength(sales: SalesPoint[], today: string, cap = 90): number {
  if (sales.length === 0) return 0;
  const earliest = sales.reduce((min, s) => (s.date < min ? s.date : min), sales[0].date);
  return clamp(diffDays(earliest, today) + 1, 1, cap);
}

// ---------------------------------------------------------------------------
// Seasonality + forecasting (narrative and charts; not the reorder rate)
// ---------------------------------------------------------------------------

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function weekdayFactors(series: DailyPoint[]): number[] {
  const ones = [1, 1, 1, 1, 1, 1, 1];
  if (series.length < 14) return ones;
  const window = series.slice(-56);
  const overall = mean(window.map((p) => p.quantity));
  if (overall < 0.05) return ones;

  const buckets: number[][] = [[], [], [], [], [], [], []];
  for (const point of window) buckets[weekdayOf(point.date)].push(point.quantity);

  const raw = buckets.map((bucket) => (bucket.length === 0 ? 1 : mean(bucket) / overall));
  // Normalise so the average factor is 1, then bound the outliers. Bounding
  // after normalising keeps the factors meaningful instead of re-inflating
  // them with a second normalisation pass.
  const factorMean = mean(raw);
  return raw.map((f) => round4(clamp(factorMean > 0 ? f / factorMean : 1, 0.6, 1.6)));
}

function sesLevel(values: number[], alpha = 0.35): number {
  if (values.length === 0) return 0;
  let level = mean(values.slice(0, Math.min(7, values.length)));
  for (let i = 0; i < values.length; i++) {
    level = alpha * values[i] + (1 - alpha) * level;
  }
  return level;
}

export function forecastDaily(
  series: DailyPoint[],
  horizonDays: number,
  today: string,
): ForecastResult {
  const factors = weekdayFactors(series);
  const empty: ForecastResult = {
    daily: new Array(Math.max(1, horizonDays)).fill(0),
    meanDaily: 0,
    method: 'ses-weekday',
    trendPct: 0,
    confidence: 'low',
    confidenceScore: 0,
    weekdayFactors: factors,
  };
  if (series.length === 0) return empty;

  const deseasonalised = series.map((p) => {
    const f = factors[weekdayOf(p.date)] || 1;
    return p.quantity / f;
  });

  const level = sesLevel(deseasonalised);
  const last7 = mean(deseasonalised.slice(-7));
  const prev7 = mean(deseasonalised.slice(-14, -7));
  const trendPct = prev7 > 0.2 ? clamp(last7 / prev7 - 1, -0.6, 0.6) : 0;

  const daily: number[] = [];
  for (let i = 0; i < horizonDays; i++) {
    const date = addDays(today, i + 1);
    const factor = factors[weekdayOf(date)] || 1;
    const dampedTrend = 1 + trendPct * 0.35 * Math.pow(0.9, i);
    daily.push(Math.max(0, level * dampedTrend * factor));
  }

  const recent = series.slice(-28).map((p) => p.quantity);
  const recentMean = mean(recent);
  const cv = recentMean > 0.05 ? stddev(recent) / recentMean : 1.5;
  const historyWeight = clamp(series.length / 28, 0.35, 1);
  const confidenceScore = clamp((1 - clamp(cv * 0.55, 0, 1)) * historyWeight, 0, 1);
  const confidence: Confidence =
    confidenceScore >= 0.66 ? 'high' : confidenceScore >= 0.36 ? 'medium' : 'low';

  return {
    daily: daily.map(round2),
    meanDaily: round2(mean(daily)),
    method: 'ses-weekday',
    trendPct: round4(trendPct),
    confidence,
    confidenceScore: round4(confidenceScore),
    weekdayFactors: factors,
  };
}

// ---------------------------------------------------------------------------
// ABC (Pareto) classification
// ---------------------------------------------------------------------------

export function classifyAbc(
  products: ProductSnapshot[],
  today: string,
): Map<string, { abcClass: AbcClass; revenueShare: number }> {
  const revenues = products.map((p) => {
    const start = addDays(today, -89);
    const revenue = p.sales
      .filter((s) => s.date >= start && s.date <= today)
      .reduce(
        (total, s) => total + (s.revenue ?? (s.quantity ?? 0) * (p.unitPrice || 0)),
        0,
      );
    return { id: p.id, revenue: Math.max(0, revenue) };
  });

  const total = sum(revenues.map((r) => r.revenue));
  const result = new Map<string, { abcClass: AbcClass; revenueShare: number }>();
  if (total <= 0) {
    for (const p of products) result.set(p.id, { abcClass: 'C', revenueShare: 0 });
    return result;
  }

  const sorted = [...revenues].sort((a, b) => b.revenue - a.revenue);
  let cumulative = 0;
  sorted.forEach((row, index) => {
    const share = row.revenue / total;
    cumulative += share;
    const abcClass: AbcClass =
      index === 0 || cumulative <= 0.8 ? 'A' : cumulative <= 0.95 ? 'B' : 'C';
    result.set(row.id, { abcClass, revenueShare: round4(share) });
  });
  return result;
}

// ---------------------------------------------------------------------------
// Risk and urgency (SRS §10.4)
// ---------------------------------------------------------------------------

export function riskOf(coverDays: number, leadTimeDays: number): RiskLevel {
  if (coverDays <= leadTimeDays) return 'CRITICAL';
  if (coverDays <= leadTimeDays + 3) return 'HIGH';
  if (coverDays <= leadTimeDays + 7) return 'MEDIUM';
  return 'LOW';
}

export function computeUrgency(params: {
  risk: RiskLevel;
  coverDays: number;
  leadTimeDays: number;
  trend: number;
  abcClass: AbcClass;
  revenueAtRisk: number;
  maxRevenueAtRisk: number;
}): number {
  const r = RISK_WEIGHT[params.risk];
  const c = clamp(1 - params.coverDays / Math.max(1, params.leadTimeDays + 14), 0, 1);
  const t = clamp(params.trend, 0, 1);
  const a = ABC_WEIGHT[params.abcClass];
  const v =
    params.maxRevenueAtRisk > 0
      ? clamp(params.revenueAtRisk / params.maxRevenueAtRisk, 0, 1)
      : 0;
  const score = 100 * (0.35 * r + 0.25 * c + 0.15 * t + 0.15 * a + 0.1 * v);
  return Math.round(clamp(score, 0, 100));
}

// ---------------------------------------------------------------------------
// Per-product analysis
// ---------------------------------------------------------------------------

export function analyzeProduct(
  product: ProductSnapshot,
  policy: Policy,
  today: string,
  abc?: { abcClass: AbcClass; revenueShare: number },
  maxRevenueAtRisk = 0,
): ProductAnalysis {
  const windowDays = policy.velocityWindowDays ?? 90;
  const series = buildDailySeries(product.sales, today, windowDays);
  const history = historyLength(product.sales, today, windowDays);

  const demand = computeDemand(product.sales, product.stockHistory, today, policy.eventMultiplier ?? 1);
  const forecast = forecastDaily(series, 7, today);

  const abcClass = abc?.abcClass ?? 'C';
  const revenueShare = abc?.revenueShare ?? 0;
  const z = SERVICE_LEVEL_Z[abcClass];
  const lead = learnLeadTime(product.supplier.leadTimeDays, product.supplier.deliveries);

  const d = demand.d;
  const sigmaDemand = round2(stddev(demand.uncensoredSeries.slice(-28)));

  const currentStock = Math.max(0, product.currentStock);
  const onOrder = Math.max(0, product.onOrder);
  const stockPosition = currentStock + onOrder;
  const leadTime = lead.learnedDays;
  const reviewDays = Math.max(0, policy.reviewPeriodDays);

  let safetyStockUnits: number;
  let safetyStockMethod: 'z' | 'days-fallback';
  if (d > EPSILON && demand.uncensoredSeries.length >= 14) {
    safetyStockUnits = round2(
      z * Math.sqrt(leadTime * sigmaDemand ** 2 + d ** 2 * lead.sigmaDays ** 2),
    );
    safetyStockMethod = 'z';
  } else {
    safetyStockUnits = round2(d * Math.max(0, policy.safetyStockDays));
    safetyStockMethod = 'days-fallback';
  }

  const reorderPoint = round2(d * leadTime + safetyStockUnits);
  const targetStock = round2(reorderPoint + d * reviewDays);

  const daysOfCover =
    d > EPSILON ? round2(Math.min(stockPosition / d, INFINITE_COVER)) : INFINITE_COVER;
  const daysOfCoverExcludingOnOrder =
    d > EPSILON ? round2(Math.min(currentStock / d, INFINITE_COVER)) : INFINITE_COVER;

  // Standard (s, S) policy: only replenish once the position reaches the reorder
  // point. Being below target alone is not a reason to order (SRS §10.3).
  const belowReorderPoint = d > EPSILON && stockPosition <= reorderPoint;
  const suggestedQtyRaw = belowReorderPoint
    ? round2(Math.max(0, targetStock - stockPosition))
    : 0;
  let suggestedQty = 0;
  if (suggestedQtyRaw > 0) {
    const pack = product.packSize > 0 ? product.packSize : 1;
    const moq = Math.max(0, product.moq);
    suggestedQty = roundUpToPack(Math.max(suggestedQtyRaw, moq), pack);
  }

  const risk: RiskLevel = d > EPSILON ? riskOf(daysOfCover, leadTime) : 'LOW';

  const revenueAtRisk = round2(
    Math.max(0, d * leadTime - stockPosition) * Math.max(0, product.unitPrice),
  );

  const urgencyScore = computeUrgency({
    risk,
    coverDays: daysOfCover,
    leadTimeDays: leadTime,
    trend: demand.trend,
    abcClass,
    revenueAtRisk,
    maxRevenueAtRisk,
  });

  const last30 = sum(series.slice(-30).map((p) => p.quantity));
  const soldInWindow = sum(series.map((p) => p.quantity)) > 0;
  const deadStock = currentStock > 0 && last30 === 0 && soldInWindow;

  const reasons: string[] = [];
  const censoringNote =
    demand.censoredDays28 > 0 && demand.censoringAvailable
      ? ` · ${demand.censoredDays28} censored day(s) in 28`
      : '';
  reasons.push(
    `Sells ~${d.toFixed(1)} ${product.unit}/day (7d ${demand.avg7.toFixed(1)}, 14d ${demand.avg14.toFixed(1)}, 28d ${demand.avg28.toFixed(1)}${censoringNote}).`,
  );
  if (Math.abs(demand.trend) >= 0.08) {
    const direction = demand.trend > 0 ? 'up' : 'down';
    reasons.push(
      `Demand trending ${direction} ${Math.abs(demand.trend * 100).toFixed(0)}% versus the previous week.`,
    );
  }
  if (!demand.censoringAvailable) {
    reasons.push(
      'No opening-stock history is available, so demand could not be corrected for stockouts.',
    );
  }
  if (demand.flagged) {
    reasons.push(
      `Every day in the last 7 was censored; the last uncensored rate (${demand.avg7.toFixed(1)} ${product.unit}/day) was reused.`,
    );
  }
  reasons.push(
    `Stock position ${stockPosition} ${product.unit} (${currentStock} on hand${onOrder > 0 ? ` + ${onOrder} on order` : ''}) = ${daysOfCover >= INFINITE_COVER ? 'no' : daysOfCover.toFixed(1)} days of cover.`,
  );
  reasons.push(
    `Reorder point ${reorderPoint.toFixed(0)} ${product.unit}: ${d.toFixed(1)}/day × ${leadTime.toFixed(1)}-day learned lead time (${lead.samples} delivery sample(s), σ ${lead.sigmaDays.toFixed(1)}d) + safety stock ${safetyStockUnits.toFixed(0)} (${safetyStockMethod === 'z' ? `z ${z} for class ${abcClass}` : 'fixed-days fallback'}).`,
  );
  if (currentStock < reorderPoint) {
    reasons.push(
      `On hand is below the reorder point by ${(reorderPoint - currentStock).toFixed(0)} ${product.unit}.`,
    );
  }
  if (suggestedQty > 0) {
    reasons.push(
      `Order ${suggestedQty} ${product.unit} to reach ${targetStock.toFixed(0)} ${product.unit} of cover (lead time + ${reviewDays}-day review cycle + safety).`,
    );
  } else if (!belowReorderPoint && d > EPSILON) {
    reasons.push(
      `Stock position is above the ${reorderPoint.toFixed(0)}-unit reorder point; no order needed this cycle.`,
    );
  }
  if (onOrder > 0) {
    reasons.push(`${onOrder} ${product.unit} already on order are counted in the stock position.`);
  }
  if (deadStock) {
    reasons.push(
      `No sales in the last 30 days despite ${currentStock} ${product.unit} on hand — dead stock.`,
    );
  }
  if (forecast.confidence !== 'high') {
    reasons.push(
      `Forecast confidence is ${forecast.confidence} (weekday seasonality + exponential smoothing on ${history} days of history).`,
    );
  }
  if (risk === 'CRITICAL' && d > EPSILON) {
    reasons.push(
      `At this velocity the next supplier order will land after the stock runs out unless it ships today.`,
    );
  }

  const projectedStockoutDate =
    d > EPSILON && daysOfCover < INFINITE_COVER ? addDays(today, Math.floor(daysOfCover)) : null;

  return {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    category: product.category,
    unit: product.unit,
    supplier: product.supplier,
    unitCost: product.unitCost,
    unitPrice: product.unitPrice,
    currentStock,
    onOrder,
    stockPosition,
    avgDaily7: demand.avg7,
    avgDaily14: demand.avg14,
    avgDaily28: demand.avg28,
    avgDaily90: demand.avg90,
    velocity: d,
    trendPct: demand.trend,
    forecast,
    leadTimeDays: leadTime,
    safetyStockDays: Math.max(0, policy.safetyStockDays),
    reorderPoint,
    targetStock,
    daysOfCover,
    daysOfCoverExcludingOnOrder,
    projectedStockoutDate,
    censoredDays7: demand.censoredDays7,
    censoredDays14: demand.censoredDays14,
    censoredDays28: demand.censoredDays28,
    demandFlagged: demand.flagged,
    censoringAvailable: demand.censoringAvailable,
    leadTimePromisedDays: lead.promisedDays,
    leadTimeLearnedDays: lead.learnedDays,
    sigmaLeadDays: lead.sigmaDays,
    leadTimeSamples: lead.samples,
    sigmaDailyDemand: sigmaDemand,
    serviceLevelZ: z,
    safetyStockUnits,
    safetyStockMethod,
    risk,
    urgencyScore,
    revenueAtRisk,
    suggestedQty,
    suggestedQtyRaw,
    orderValue: round2(suggestedQty * product.unitCost),
    abcClass,
    revenueShare,
    confidence: forecast.confidence,
    reasons,
    deadStock,
  };
}

export function analyzePortfolio(
  products: ProductSnapshot[],
  policy: Policy,
  today: string,
): { analyses: ProductAnalysis[]; summary: PortfolioSummary } {
  const abc = classifyAbc(products, today);
  const first = products.map((p) => analyzeProduct(p, policy, today, abc.get(p.id)));
  const maxRevenueAtRisk = first.reduce((max, a) => Math.max(max, a.revenueAtRisk), 0);

  const analyses = first.map((analysis) =>
    maxRevenueAtRisk > 0
      ? {
          ...analysis,
          urgencyScore: computeUrgency({
            risk: analysis.risk,
            coverDays: analysis.daysOfCover,
            leadTimeDays: analysis.leadTimeDays,
            trend: analysis.trendPct,
            abcClass: analysis.abcClass,
            revenueAtRisk: analysis.revenueAtRisk,
            maxRevenueAtRisk,
          }),
        }
      : analysis,
  );
  analyses.sort((a, b) => b.urgencyScore - a.urgencyScore || a.name.localeCompare(b.name));

  const inventoryValue = round2(sum(products.map((p) => p.currentStock * p.unitCost)));
  const demandCost = sum(analyses.map((a) => a.velocity * a.unitCost));

  const summary: PortfolioSummary = {
    skuCount: products.length,
    inventoryValue,
    stockoutNow: analyses.filter((a) => a.currentStock <= 0 && a.velocity > 0).length,
    atRiskCount: analyses.filter((a) => a.risk !== 'LOW').length,
    criticalCount: analyses.filter((a) => a.risk === 'CRITICAL').length,
    highCount: analyses.filter((a) => a.risk === 'HIGH').length,
    mediumCount: analyses.filter((a) => a.risk === 'MEDIUM').length,
    lowCount: analyses.filter((a) => a.risk === 'LOW').length,
    capitalRequired: round2(sum(analyses.map((a) => a.orderValue))),
    unitsToOrder: sum(analyses.map((a) => a.suggestedQty)),
    projectedRevenueAtRisk: round2(sum(analyses.map((a) => a.revenueAtRisk))),
    fastMoverCount: analyses.filter((a) => a.abcClass === 'A').length,
    deadStockCount: analyses.filter((a) => a.deadStock).length,
    coverageDays: demandCost > 0 ? round2(inventoryValue / demandCost) : 0,
  };

  return { analyses, summary };
}

// ---------------------------------------------------------------------------
// Purchase-order planning (deterministic grouping, no LLM involved)
// ---------------------------------------------------------------------------

export function planPurchaseOrders(
  analyses: ProductAnalysis[],
  today: string,
): SupplierOrderPlan[] {
  const bySupplier = new Map<string, SupplierOrderPlan>();

  for (const analysis of analyses) {
    if (analysis.suggestedQty <= 0) continue;
    const supplier = analysis.supplier;
    let plan = bySupplier.get(supplier.id);
    if (!plan) {
      plan = {
        supplier,
        lines: [],
        totalValue: 0,
        belowMinOrderValue: false,
        expectedDelivery: addDays(today, Math.ceil(analysis.leadTimeDays)),
        maxLeadTimeDays: analysis.leadTimeDays,
      };
      bySupplier.set(supplier.id, plan);
    }
    plan.lines.push({
      productId: analysis.productId,
      sku: analysis.sku,
      name: analysis.name,
      unit: analysis.unit,
      quantity: analysis.suggestedQty,
      unitCost: analysis.unitCost,
      lineTotal: analysis.orderValue,
      risk: analysis.risk,
    });
    plan.totalValue += analysis.orderValue;
    plan.maxLeadTimeDays = Math.max(plan.maxLeadTimeDays, analysis.leadTimeDays);
  }

  const plans = [...bySupplier.values()];
  for (const plan of plans) {
    plan.totalValue = round2(plan.totalValue);
    plan.lines = plan.lines.map((line) => ({
      ...line,
      unitCost: round2(line.unitCost),
      lineTotal: round2(line.lineTotal),
    }));
    plan.belowMinOrderValue = plan.totalValue < plan.supplier.minOrderValue;
    plan.expectedDelivery = addDays(today, Math.ceil(plan.maxLeadTimeDays));
    plan.lines.sort((a, b) => RISK_WEIGHT[b.risk] - RISK_WEIGHT[a.risk] || b.lineTotal - a.lineTotal);
  }

  plans.sort((a, b) => b.totalValue - a.totalValue);
  return plans;
}

// ---------------------------------------------------------------------------
// Supplier delivery monitoring
// ---------------------------------------------------------------------------

export function detectSupplierDelays(
  orders: PurchaseOrderRef[],
  today: string,
): DeliveryException[] {
  const openStatuses = new Set(['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED']);
  const exceptions: DeliveryException[] = [];

  for (const order of orders) {
    if (!openStatuses.has(order.status)) continue;
    const daysLate = diffDays(order.expectedDelivery, today);
    if (daysLate <= 0) continue;
    exceptions.push({
      purchaseOrder: order,
      daysLate,
      severity: daysLate >= 5 ? 'CRITICAL' : daysLate >= 2 ? 'HIGH' : 'MEDIUM',
    });
  }

  exceptions.sort((a, b) => b.daysLate - a.daysLate);
  return exceptions;
}

export function forecastRevenueSeries(
  sales: SalesPoint[],
  endDate: string,
  windowDays: number,
): DailyPoint[] {
  return buildDailySeries(sales, endDate, windowDays);
}

export function weekdayName(dayIndex: number): string {
  return WEEKDAY_NAMES[((dayIndex % 7) + 7) % 7];
}
