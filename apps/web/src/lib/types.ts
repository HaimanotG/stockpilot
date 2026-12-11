export type Risk = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type AbcClass = 'A' | 'B' | 'C';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  company: string;
  role: string;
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

export interface AnalysisCard {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  risk: Risk;
  abcClass: AbcClass;
  urgencyScore: number;
  currentStock: number;
  onOrder: number;
  daysOfCover: number;
  velocity: number;
  trendPct: number;
  suggestedQty: number;
  orderValue: number;
  revenueAtRisk: number;
  leadTimeDays: number;
  projectedStockoutDate: string | null;
  supplierId: string;
  supplierName: string;
  confidence: 'high' | 'medium' | 'low';
  deadStock: boolean;
}

export interface TrendPoint {
  date: string;
  units: number;
  revenue: number;
}

export interface ActivityItem {
  id: string;
  title: string;
  detail: string | null;
  level: 'info' | 'success' | 'warn' | 'error';
  phase: string;
  createdAt: string;
  runId: string;
  runType: string | null;
  runStatus: string | null;
}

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

export interface DashboardData {
  summary: PortfolioSummary;
  roi: RoiReport;
  trend: TrendPoint[];
  risk: AnalysisCard[];
  recommendations: AnalysisCard[];
  fastMovers: Array<{
    productId: string;
    sku: string;
    name: string;
    category: string;
    unit: string;
    units7: number;
    revenue7: number;
    trendPct: number;
    abcClass: AbcClass;
    risk: Risk;
    currentStock: number;
    daysOfCover: number;
    leadTimeDays: number;
  }>;
  categories: Array<{
    category: string;
    skus: number;
    inventoryValue: number;
    atRisk: number;
    units: number;
  }>;
  activity: ActivityItem[];
  approvals: { pending: number };
  purchaseOrders: {
    open: number;
    delayed: number;
    openValue: number;
    byStatus: Array<{ status: string; count: number; value: number }>;
  };
  lastRun: AgentRunSummary | null;
  policy: { safetyStockDays: number; reviewPeriodDays: number; riskHorizonDays: number };
  generatedAt: string;
  today: string;
}

export interface InventoryResponse {
  items: AnalysisCard[];
  total: number;
  page: number;
  pageSize: number;
  categories: string[];
  summary: PortfolioSummary;
  generatedAt: string;
}

export interface DailyPoint {
  date: string;
  quantity: number;
}

export interface ForecastPoint {
  date: string;
  day: string;
  units: number;
}

export interface ProductAnalysis {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitCost: number;
  unitPrice: number;
  risk: Risk;
  abcClass: AbcClass;
  urgencyScore: number;
  currentStock: number;
  onOrder: number;
  stockPosition: number;
  velocity: number;
  avgDaily7: number;
  avgDaily14: number;
  avgDaily28: number;
  trendPct: number;
  daysOfCover: number;
  daysOfCoverExcludingOnOrder: number;
  projectedStockoutDate: string | null;
  leadTimeDays: number;
  safetyStockDays: number;
  reorderPoint: number;
  targetStock: number;
  suggestedQty: number;
  suggestedQtyRaw: number;
  orderValue: number;
  revenueAtRisk: number;
  revenueShare: number;
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
  deadStock: boolean;
  supplier: {
    id: string;
    name: string;
    email: string;
    leadTimeDays: number;
    minOrderValue: number;
    reliabilityScore: number;
  };
  forecast: {
    daily: number[];
    meanDaily: number;
    trendPct: number;
    confidence: string;
    weekdayFactors: number[];
  };
}

export interface InventoryDetail {
  analysis: ProductAnalysis;
  series: DailyPoint[];
  forecast: ForecastPoint[];
  purchaseOrders: Array<{
    id: string;
    poNumber: string;
    status: string;
    supplierName: string;
    totalValue: number;
    expectedDelivery: string;
    createdAt: string;
    quantity: number;
  }>;
  today: string;
}

export interface PurchaseOrderListItem {
  id: string;
  poNumber: string;
  status: string;
  supplierId: string;
  supplierName: string;
  supplierEmail: string;
  totalValue: number;
  expectedDelivery: string;
  createdAt: string;
  sentAt: string | null;
  lineCount: number;
  unitCount: number;
  emailStatus: string | null;
  isLate: boolean;
}

export interface PurchaseOrdersResponse {
  items: PurchaseOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
  stats: Array<{ status: string; count: number; value: number }>;
}

export interface PurchaseOrderDetail {
  id: string;
  poNumber: string;
  status: string;
  totalValue: number;
  expectedDelivery: string;
  createdAt: string;
  approvedAt: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  notes: string | null;
  supplier: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    leadTimeDays: number;
    minOrderValue: number;
    reliabilityScore: number;
  };
  lines: Array<{
    id: string;
    sku: string;
    name: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
    product: { id: string; sku: string; name: string; unit: string };
  }>;
  emails: Array<{
    id: string;
    toEmail: string;
    subject: string;
    body: string;
    status: string;
    provider: string;
    providerMessageId: string | null;
    sentAt: string | null;
    error: string | null;
  }>;
  followUps: Array<{
    id: string;
    scheduledFor: string;
    status: string;
    calendarEventId: string | null;
    note: string | null;
  }>;
  approval: { id: string; status: string; title: string; createdAt: string; decidedAt: string | null } | null;
  agentRun: { id: string; type: string; status: string; startedAt: string } | null;
}

export interface ApprovalListItem {
  id: string;
  type: string;
  status: string;
  title: string;
  summary: string;
  rationale: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  poCount: number;
  emailCount: number;
  payload: Record<string, unknown>;
  run: { id: string; type: string; status: string } | null;
}

export interface ApprovalsResponse {
  items: ApprovalListItem[];
  pending: number;
}

export interface ApprovalDetail {
  id: string;
  type: string;
  status: string;
  title: string;
  summary: string;
  rationale: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  payload: Record<string, unknown>;
  purchaseOrders: Array<{
    id: string;
    poNumber: string;
    status: string;
    totalValue: number;
    expectedDelivery: string;
    notes: string | null;
    supplier: {
      id: string;
      name: string;
      email: string;
      leadTimeDays: number;
      minOrderValue: number;
      reliabilityScore: number;
    };
    lines: Array<{
      id: string;
      sku: string;
      name: string;
      quantity: number;
      unitCost: number;
      lineTotal: number;
    }>;
    followUps: Array<{ id: string; scheduledFor: string; status: string; calendarEventId: string | null }>;
  }>;
  emails: Array<{
    id: string;
    toEmail: string;
    subject: string;
    body: string;
    status: string;
    purchaseOrderId: string | null;
    purchaseOrder: { id: string; poNumber: string } | null;
  }>;
  run: {
    id: string;
    type: string;
    status: string;
    headline: string | null;
    summary: string | null;
    startedAt: string;
    finishedAt: string | null;
  } | null;
}

export interface ExecutionReceipt {
  poNumber: string;
  orderStatus: string;
  emailStatus: string;
  messageId?: string;
  error?: string;
  followUpDate?: string;
}

export interface AgentRunSummary {
  id: string;
  type: string;
  status: string;
  trigger: string;
  commandText: string | null;
  summary: string | null;
  headline: string | null;
  stats: Record<string, unknown> | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  _count?: { events: number; purchaseOrders: number; approvals: number };
}

export interface AgentEvent {
  id: string;
  runId: string;
  seq: number;
  phase: string;
  level: 'info' | 'success' | 'warn' | 'error';
  title: string;
  detail: string | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export interface AgentRunDetail extends AgentRunSummary {
  events: AgentEvent[];
  purchaseOrders: Array<{
    id: string;
    poNumber: string;
    status: string;
    totalValue: number;
    expectedDelivery: string;
    supplier: { id: string; name: string };
    _count: { lines: number };
  }>;
  approvals: Array<{
    id: string;
    type: string;
    status: string;
    title: string;
    summary: string;
    createdAt: string;
    decidedAt: string | null;
  }>;
  report: {
    id: string;
    title: string;
    markdown: string;
    createdAt: string;
  } | null;
}

export interface AgentStatus {
  ai: { mode: 'gemini' | 'template'; model: string | null; lastError: string | null };
  integrations: { sheets: string; gmail: string; calendar: string; gemini: string };
  scheduler: { enabled: boolean; cron: string; timezone: string; endpoint: string };
  lastRun: AgentRunSummary | null;
  pendingApprovals: number;
  openPurchaseOrders: number;
  skuCount: number;
}

export interface ReportListItem {
  id: string;
  date: string;
  type: string;
  title: string;
  metrics: PortfolioSummary | null;
  runId: string | null;
  createdAt: string;
}

export interface ReportsResponse {
  items: ReportListItem[];
  total: number;
}

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string | null;
  leadTimeDays: number;
  minOrderValue: number;
  reliabilityScore: number;
  skuCount: number;
  inventoryValue: number;
  openOrders: number;
  openValue: number;
}

export interface IntegrationStatus {
  provider: string;
  label: string;
  status: 'CONNECTED' | 'DEMO_MODE' | 'DISCONNECTED' | 'ERROR';
  mode: 'real' | 'demo';
  detail: string;
  accountEmail: string | null;
  lastSyncAt: string | null;
  lastExportAt?: string | null;
}

export interface IntegrationsResponse {
  integrations: IntegrationStatus[];
  modes: { sheets: string; gmail: string; calendar: string; gemini: string };
}
