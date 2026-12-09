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
}

export interface Policy {
  safetyStockDays: number;
  reviewPeriodDays: number;
  /** Horizon used when classifying risk, in days. */
  riskHorizonDays: number;
  /** Days of history considered "recent" for velocity. */
  velocityWindowDays?: number;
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
