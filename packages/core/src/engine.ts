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

export const DAY_MS = 86_400_000;
const INFINITE_COVER = 999;

// ---------------------------------------------------------------------------
// Date + math helpers (UTC, date-key based so the engine is timezone-stable)
// ---------------------------------------------------------------------------

export function parseDateKey(key: string): Date {
  return new Date(`${key.slice(0, 10)}T00:00:00.000Z`);
}

export function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setUTCDate(d.getUTCDate() + days);
  return toDateKey(d);
}

export function diffDays(from: string, to: string): number {
  return Math.round((parseDateKey(to).getTime() - parseDateKey(from).getTime()) / DAY_MS);
}

export function weekdayOf(key: string): number {
  return parseDateKey(key).getUTCDay();
}

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const mean = (values: number[]) =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export const round2 = (n: number) => Math.round(n * 100) / 100;

function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}

export function roundUpToPack(quantity: number, packSize: number): number {
  const pack = packSize > 0 ? packSize : 1;
  return Math.ceil(quantity / pack) * pack;
}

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
// Seasonality + forecasting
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

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function sesLevel(values: number[], alpha = 0.28): number {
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
// Per-product analysis
// ---------------------------------------------------------------------------

const RISK_BASE: Record<RiskLevel, number> = {
  CRITICAL: 55,
  HIGH: 35,
  MEDIUM: 18,
  LOW: 4,
};

const ABC_BONUS: Record<AbcClass, number> = { A: 10, B: 5, C: 1 };

export function analyzeProduct(
  product: ProductSnapshot,
  policy: Policy,
  today: string,
  abc?: { abcClass: AbcClass; revenueShare: number },
): ProductAnalysis {
  const velocityWindow = policy.velocityWindowDays ?? 90;
  const series = buildDailySeries(product.sales, today, velocityWindow);
  const history = historyLength(product.sales, today, velocityWindow);

  const avgDaily7 = round2(mean(series.slice(-7).map((p) => p.quantity)));
  const avgDaily14 = round2(mean(series.slice(-14).map((p) => p.quantity)));
  const avgDaily28 = round2(mean(series.slice(-28).map((p) => p.quantity)));
  const avgDaily90 = round2(mean(series.map((p) => p.quantity)));

  let velocity: number;
  if (history >= 28) velocity = 0.35 * avgDaily7 + 0.45 * avgDaily14 + 0.2 * avgDaily28;
  else if (history >= 14) velocity = 0.6 * avgDaily7 + 0.4 * avgDaily14;
  else velocity = mean(series.slice(-history).map((p) => p.quantity));
  velocity = round2(Math.max(0, velocity));

  const forecast = forecastDaily(series, 7, today);
  // The forecast is the planning signal; velocity is the fallback for
  // very short or very sparse histories.
  const demandRate = round2(Math.max(forecast.meanDaily, velocity * 0.35));

  const currentStock = Math.max(0, product.currentStock);
  const onOrder = Math.max(0, product.onOrder);
  const stockPosition = currentStock + onOrder;
  const leadTime = Math.max(0, product.supplier.leadTimeDays);
  const safetyDays = Math.max(0, policy.safetyStockDays);
  const reviewDays = Math.max(0, policy.reviewPeriodDays);

  const daysOfCover =
    demandRate > 0.01 ? round2(Math.min(stockPosition / demandRate, INFINITE_COVER)) : INFINITE_COVER;
  const daysOfCoverExcludingOnOrder =
    demandRate > 0.01 ? round2(Math.min(currentStock / demandRate, INFINITE_COVER)) : INFINITE_COVER;

  const reorderPoint = round2(demandRate * (leadTime + safetyDays));
  const targetStock = round2(demandRate * (leadTime + reviewDays + safetyDays));

  // Standard (s, S) policy: only replenish once the stock position has fallen
  // to the reorder point. Being below target alone is not a reason to order.
  const belowReorderPoint = stockPosition <= reorderPoint;
  const suggestedQtyRaw = belowReorderPoint ? round2(Math.max(0, targetStock - stockPosition)) : 0;
  let suggestedQty = 0;
  if (suggestedQtyRaw > 0) {
    const pack = product.packSize > 0 ? product.packSize : 1;
    const moq = Math.max(0, product.moq);
    suggestedQty = roundUpToPack(Math.max(suggestedQtyRaw, moq), pack);
  }

  const abcClass = abc?.abcClass ?? 'C';
  const revenueShare = abc?.revenueShare ?? 0;

  let risk: RiskLevel;
  if (demandRate <= 0.01) risk = 'LOW';
  else if (daysOfCover <= leadTime) risk = 'CRITICAL';
  else if (daysOfCover <= leadTime + 3) risk = 'HIGH';
  else if (daysOfCover <= leadTime + 7) risk = 'MEDIUM';
  else risk = 'LOW';

  const revenueAtRisk = round2(
    Math.max(0, demandRate * leadTime - stockPosition) * Math.max(0, product.unitPrice),
  );

  const coverPressure = clamp(1 - daysOfCover / Math.max(1, leadTime + 7), 0, 1);
  const revenuePressure = clamp(Math.log10(1 + revenueAtRisk) / 5, 0, 1);
  const trendBonus = clamp(forecast.trendPct, 0, 0.5) / 0.5;
  const urgencyScore = Math.round(
    clamp(
      RISK_BASE[risk] + coverPressure * 15 + revenuePressure * 15 + ABC_BONUS[abcClass] + trendBonus * 5,
      0,
      100,
    ),
  );

  const last30 = sum(series.slice(-30).map((p) => p.quantity));
  const soldInWindow = sum(series.map((p) => p.quantity)) > 0;
  const deadStock = currentStock > 0 && last30 === 0 && soldInWindow;

  const reasons: string[] = [];
  reasons.push(
    `Sells ~${demandRate.toFixed(1)} ${product.unit}/day (7d ${avgDaily7.toFixed(1)}, 14d ${avgDaily14.toFixed(1)}, 28d ${avgDaily28.toFixed(1)}).`,
  );
  if (Math.abs(forecast.trendPct) >= 0.08) {
    const direction = forecast.trendPct > 0 ? 'up' : 'down';
    reasons.push(
      `Demand trending ${direction} ${Math.abs(forecast.trendPct * 100).toFixed(0)}% versus the previous week.`,
    );
  }
  reasons.push(
    `Stock position ${stockPosition} ${product.unit} (${currentStock} on hand${onOrder > 0 ? ` + ${onOrder} on order` : ''}) = ${daysOfCover >= INFINITE_COVER ? 'no' : daysOfCover.toFixed(1)} days of cover.`,
  );
  reasons.push(
    `Reorder point ${reorderPoint.toFixed(0)} ${product.unit} with a ${leadTime}-day supplier lead time and ${safetyDays}-day safety buffer.`,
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
  } else if (!belowReorderPoint && demandRate > 0.01) {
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
  if (risk === 'CRITICAL' && demandRate > 0.01) {
    reasons.push(
      `At this velocity the next supplier order will land after the stock runs out unless it ships today.`,
    );
  }

  const projectedStockoutDate =
    demandRate > 0.01 && daysOfCover < INFINITE_COVER ? addDays(today, Math.floor(daysOfCover)) : null;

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
    avgDaily7,
    avgDaily14,
    avgDaily28,
    avgDaily90,
    velocity,
    trendPct: forecast.trendPct,
    forecast,
    leadTimeDays: leadTime,
    safetyStockDays: safetyDays,
    reorderPoint,
    targetStock,
    daysOfCover,
    daysOfCoverExcludingOnOrder,
    projectedStockoutDate,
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
  const analyses = products.map((p) => analyzeProduct(p, policy, today, abc.get(p.id)));
  analyses.sort((a, b) => b.urgencyScore - a.urgencyScore || a.name.localeCompare(b.name));

  const inventoryValue = round2(sum(products.map((p) => p.currentStock * p.unitCost)));
  const demandCost = sum(analyses.map((a) => a.forecast.meanDaily * a.unitCost));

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
        expectedDelivery: addDays(today, supplier.leadTimeDays),
        maxLeadTimeDays: supplier.leadTimeDays,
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
    plan.maxLeadTimeDays = Math.max(plan.maxLeadTimeDays, supplier.leadTimeDays);
  }

  const plans = [...bySupplier.values()];
  for (const plan of plans) {
    plan.totalValue = round2(plan.totalValue);
    plan.lines = plan.lines.map((line) => ({ ...line, unitCost: round2(line.unitCost), lineTotal: round2(line.lineTotal) }));
    plan.belowMinOrderValue = plan.totalValue < plan.supplier.minOrderValue;
    plan.expectedDelivery = addDays(today, plan.maxLeadTimeDays);
    plan.lines.sort((a, b) => RISK_BASE[b.risk] - RISK_BASE[a.risk] || b.lineTotal - a.lineTotal);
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
