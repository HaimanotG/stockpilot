/**
 * Shared domain contracts for the deterministic inventory engine.
 *
 * Rule of the system: every number that ends up in a purchase order is
 * produced here, by auditable arithmetic. The LLM only reads these outputs.
 */

export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type AbcClass = 'A' | 'B' | 'C';
export type Confidence = 'high' | 'medium' | 'low';

export interface SalesPoint {
  /** ISO date, YYYY-MM-DD */
  date: string;
  quantity: number;
  revenue?: number;
}

export interface SupplierRef {
  id: string;
  name: string;
  email: string;
  leadTimeDays: number;
  minOrderValue: number;
  reliabilityScore: number;
  /** Observed deliveries, ascending by date. Absent means no history yet. */
  deliveries?: DeliveryObservation[];
}

/**
 * One observed delivery. The engine learns the expected lead time from these
 * (SRS §10.2); the promised lead time is only the initial prior.
 */
export interface DeliveryObservation {
  /** ISO date the goods actually arrived. */
  receivedAt: string;
  promisedDays: number;
  actualDays: number;
  /** Share of ordered units received, 0–1. */
  fillRate?: number;
}

/** Opening stock for one trading day, used to censor stockout-shortened sales. */
export interface StockPoint {
  /** ISO date, YYYY-MM-DD */
  date: string;
  onHand: number;
}

export interface ProductSnapshot {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  /** Units already ordered but not yet received. */
  onOrder: number;
  unitCost: number;
  unitPrice: number;
  /** Units per case / pack. Orders are rounded up to this multiple. */
  packSize: number;
  /** Minimum order quantity in units. */
  moq: number;
  supplier: SupplierRef;
  /** Sales history ascending by date. */
  sales: SalesPoint[];
  /**
   * Daily opening stock. Without it, demand cannot be censored and the analysis
   * says so (`censoringAvailable: false`) instead of pretending the sales are
   * a clean demand signal (SRS §10.1).
   */
  stockHistory?: StockPoint[];
}

export interface Policy {
  safetyStockDays: number;
  reviewPeriodDays: number;
  /** Horizon used when classifying risk, in days. */
  riskHorizonDays: number;
  /** Days of history considered "recent" for velocity. */
  velocityWindowDays?: number;
  /** Owner-confirmed event multiplier m, bounded 0.5–3.0 (SRS §10.1). */
  eventMultiplier?: number;
}

export interface ForecastResult {
  /** One value per day starting tomorrow. */
  daily: number[];
  /** Mean forecast daily units across the horizon. */
  meanDaily: number;
  method: 'ses-weekday';
  trendPct: number;
  confidence: Confidence;
  confidenceScore: number;
  weekdayFactors: number[];
}

export interface ProductAnalysis {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  supplier: SupplierRef;
  unitCost: number;
  unitPrice: number;
  currentStock: number;
  onOrder: number;
  stockPosition: number;

  avgDaily7: number;
  avgDaily14: number;
  avgDaily28: number;
  avgDaily90: number;
  velocity: number;
  trendPct: number;
  forecast: ForecastResult;

  leadTimeDays: number;
  safetyStockDays: number;
  reorderPoint: number;
  targetStock: number;
  daysOfCover: number;
  daysOfCoverExcludingOnOrder: number;
  projectedStockoutDate: string | null;

  // --- v1.2 demand (SRS §10.1) -------------------------------------------
  /** Days excluded from the averages because the day began with zero stock. */
  censoredDays7: number;
  censoredDays14: number;
  censoredDays28: number;
  /** Every day of the 7-day window was censored; the last uncensored rate was reused. */
  demandFlagged: boolean;
  /** False when no opening-stock history was supplied, so censoring could not run. */
  censoringAvailable: boolean;

  // --- v1.2 supply (SRS §10.2–10.3) --------------------------------------
  /** Promised lead time before learning. */
  leadTimePromisedDays: number;
  /** Learned lead time L̂: EWMA of actual deliveries, seeded by the promise. */
  leadTimeLearnedDays: number;
  sigmaLeadDays: number;
  leadTimeSamples: number;
  sigmaDailyDemand: number;
  serviceLevelZ: number;
  safetyStockUnits: number;
  safetyStockMethod: 'z' | 'days-fallback';

  risk: RiskLevel;
  /** 0-100, deterministic. Used for ordering the approval queue. */
  urgencyScore: number;
  revenueAtRisk: number;

  suggestedQty: number;
  suggestedQtyRaw: number;
  orderValue: number;
  abcClass: AbcClass;
  revenueShare: number;

  confidence: Confidence;
  /** Human-readable, rule-generated justification. */
  reasons: string[];
  /** Product has stock but no sales in 30 days. */
  deadStock: boolean;
}

export interface PortfolioSummary {
  skuCount: number;
  inventoryValue: number;
  stockoutNow: number;
  atRiskCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  capitalRequired: number;
  unitsToOrder: number;
  projectedRevenueAtRisk: number;
  fastMoverCount: number;
  deadStockCount: number;
  coverageDays: number;
}

export interface SupplierOrderPlan {
  supplier: SupplierRef;
  lines: Array<{
    productId: string;
    sku: string;
    name: string;
    unit: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
    risk: RiskLevel;
  }>;
  totalValue: number;
  belowMinOrderValue: boolean;
  expectedDelivery: string;
  maxLeadTimeDays: number;
}

export interface PurchaseOrderRef {
  id: string;
  poNumber: string;
  supplierName: string;
  supplierEmail?: string;
  status: string;
  expectedDelivery: string;
  totalValue: number;
  createdAt: string;
}

export interface DeliveryException {
  purchaseOrder: PurchaseOrderRef;
  daysLate: number;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
}

// ---------------------------------------------------------------------------
// Budget optimiser (SRS §10.5)
// ---------------------------------------------------------------------------

export interface BudgetLine {
  sku: string;
  productId?: string;
  name?: string;
  risk: RiskLevel;
  /** Blended daily demand d. */
  demand: number;
  /** Planning horizon H = learned lead time + review period. */
  horizonDays: number;
  unitCost: number;
  /** Unit margin (unitPrice − unitCost). */
  unitMargin: number;
  /** Quantity that lifts the position to the reorder point s. */
  minQty: number;
  /** Quantity that lifts the position to the target S. */
  fullQty: number;
}

export interface BudgetDecision {
  sku: string;
  risk: RiskLevel;
  option: 'skip' | 'min' | 'full';
  qty: number;
  cost: number;
  value: number;
  /** Cost of lifting this line to s, even when unfunded. */
  cheapestOptionCost: number;
  cheapestOptionQty: number;
}

export interface BudgetPlan {
  budget: number;
  gridStep: number;
  totalCost: number;
  totalValue: number;
  decisions: BudgetDecision[];
  /** Lines that received nothing, with the cheapest option the owner could fund. */
  unfunded: BudgetDecision[];
  unfundedCritical: BudgetDecision[];
}

// ---------------------------------------------------------------------------
// Backtest (SRS §10.9)
// ---------------------------------------------------------------------------

export interface BacktestPolicy {
  reviewPeriodDays: number;
  z: number;
  sigmaDemand: number;
  safetyStockDays?: number;
}

export interface BacktestBaseline {
  /** Order when position falls to this many days of trailing 30-day demand. */
  triggerCoverDays: number;
  /** Order this many days of demand. */
  orderCoverDays: number;
}

export interface BacktestInput {
  sku: string;
  /** Units demanded per day, oldest first. */
  demand: number[];
  startStock: number;
  unitCost: number;
  unitPrice: number;
  packSize: number;
  moq: number;
  /** Promised = actual lead time for this replay. */
  leadTimeDays: number;
  sigmaLeadDays: number;
  policy: BacktestPolicy;
  baseline: BacktestBaseline;
}

export interface BacktestOrder {
  day: number;
  qty: number;
  arrivalDay: number;
}

export interface BacktestSide {
  fillRate: number;
  unitsSold: number;
  unitsDemanded: number;
  stockoutDays: number;
  averageInventoryValue: number;
  orders: BacktestOrder[];
}

export interface BacktestReport {
  sku: string;
  days: number;
  engine: BacktestSide;
  baseline: BacktestSide;
  capitalFreed: number;
  revenueProtected: number;
}
