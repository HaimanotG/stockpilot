import type { AgentStep, Planner, PlannerDecision, PlannerRequest } from './types';

/**
 * Deterministic decision copilot (SRS §5.2, §6.D, AC-17).
 *
 * The owner asks a question; this planner turns it into the smallest set of read
 * tools that can answer it, then composes the answer only from those results.
 * It is the offline planner: when live Gemini is configured it can replace this
 * behind the same `Planner` interface, but the numbers still come from tools.
 *
 * Every sentence the composer emits is built from a field a tool returned, so
 * the grounding verifier accepts it without a regeneration.
 */

export type CopilotIntent =
  | 'BUDGET'
  | 'DELAY'
  | 'SKU_WHY'
  | 'PRICE_BREAK'
  | 'SUPPLIER'
  | 'ANOMALY'
  | 'OPEN_ORDERS'
  | 'PORTFOLIO';

export interface CopilotOptions {
  question: string;
  /** Known supplier names, so "Polar" can resolve without a database call. */
  suppliers?: string[];
}

interface ScriptStep {
  tool: string;
  args: Record<string, unknown>;
}

export interface CopilotPlan {
  intent: CopilotIntent;
  steps: ScriptStep[];
  /** Set when the question cannot be answered without one more detail. */
  clarification?: string;
}

const SKU_PATTERN = /\b([A-Z]{2,5}-\d{2,6})\b/i;

export function detectCopilotPlan(options: CopilotOptions): CopilotPlan {
  const question = options.question;
  const lower = question.toLowerCase();
  const sku = question.match(SKU_PATTERN)?.[1]?.toUpperCase();
  const supplier = matchSupplier(question, options.suppliers ?? []);
  const days = matchDays(question);
  const budget = matchBudget(question);

  if (/(budget|cash|afford|birr|etb|spend|limit)/.test(lower)) {
    if (budget === undefined) {
      return {
        intent: 'BUDGET',
        steps: [],
        clarification:
          'Tell me the cash limit in birr and I will simulate which lines it funds and which critical SKUs it leaves unfunded.',
      };
    }
    return {
      intent: 'BUDGET',
      steps: [{ tool: 'simulate_budget', args: { budget } }],
    };
  }

  const delaySignal =
    /(delay|slip|slips|behind schedule|slippage)/.test(lower) ||
    (/\blate\b/.test(lower) && Boolean(supplier));

  if (delaySignal) {
    if (!supplier) {
      return {
        intent: 'DELAY',
        steps: [],
        clarification:
          'Which supplier should I slip, and by how many days? I will show every SKU that turns critical.',
      };
    }
    if (days === undefined) {
      return {
        intent: 'DELAY',
        steps: [],
        clarification: `How many days should ${supplier} slip? I will replay the cover impact.`,
      };
    }
    return {
      intent: 'DELAY',
      steps: [{ tool: 'simulate_delay', args: { supplierName: supplier, days } }],
    };
  }

  if (/(price break|price-break|tier|bulk|volume discount|discount)/.test(lower)) {
    if (!sku) {
      return {
        intent: 'PRICE_BREAK',
        steps: [],
        clarification: 'Which SKU should I check for a price break?',
      };
    }
    return { intent: 'PRICE_BREAK', steps: [{ tool: 'find_price_breaks', args: { sku } }] };
  }

  if (/(anomal|spike|jump|negative stock|data quality|weird|outlier)/.test(lower)) {
    return {
      intent: 'ANOMALY',
      steps: [{ tool: 'find_anomalies', args: { limit: 5 } }],
    };
  }

  if (/(open order|late order|orders? (are|is) late|in flight|chase|past the expected)/.test(lower)) {
    return { intent: 'OPEN_ORDERS', steps: [{ tool: 'get_open_orders', args: {} }] };
  }

  if (/(supplier|vendor|backup|compare|reliab)/.test(lower)) {
    if (sku) {
      return { intent: 'SUPPLIER', steps: [{ tool: 'compare_suppliers', args: { sku } }] };
    }
    if (supplier) {
      return {
        intent: 'SUPPLIER',
        steps: [{ tool: 'get_supplier_scorecard', args: { supplierName: supplier } }],
      };
    }
    return {
      intent: 'SUPPLIER',
      steps: [],
      clarification: 'Name a supplier or a SKU and I will compare its reliability and landed cost.',
    };
  }

  if (sku && /(why|reason|risk|cover|stockout|critical|order)/.test(lower)) {
    return {
      intent: 'SKU_WHY',
      steps: [
        { tool: 'get_sku_detail', args: { sku } },
        { tool: 'explain_sku_risk', args: { sku } },
      ],
    };
  }

  return { intent: 'PORTFOLIO', steps: [{ tool: 'get_portfolio_summary', args: {} }] };
}

export class CopilotPlanner implements Planner {
  private index = 0;
  private readonly plan: CopilotPlan;

  constructor(options: CopilotOptions) {
    this.plan = detectCopilotPlan(options);
  }

  get intent(): CopilotIntent {
    return this.plan.intent;
  }

  async next(request: PlannerRequest): Promise<PlannerDecision> {
    // Resumable: a live planner may have executed some of these tools before
    // handing back, so skip anything already observed.
    const executed = new Set(
      request.history
        .filter((step) => step.phase === 'act' && step.status === 'ok' && step.tool)
        .map((step) => step.tool),
    );

    if (this.plan.clarification && this.index === 0 && executed.size === 0) {
      this.index += 1;
      return { kind: 'final', text: this.plan.clarification };
    }

    while (this.index < this.plan.steps.length && executed.has(this.plan.steps[this.index].tool)) {
      this.index += 1;
    }

    if (this.index < this.plan.steps.length) {
      const step = this.plan.steps[this.index];
      this.index += 1;
      return { kind: 'call', call: { tool: step.tool, args: step.args } };
    }

    return { kind: 'final', text: composeCopilotAnswer(this.plan.intent, request.history) };
  }
}

// ---------------------------------------------------------------------------
// Answer composition — every value below comes from a tool result
// ---------------------------------------------------------------------------

export function composeCopilotAnswer(intent: CopilotIntent, history: AgentStep[]): string {
  switch (intent) {
    case 'BUDGET':
      return composeBudget(resultOf(history, 'simulate_budget'));
    case 'DELAY':
      return composeDelay(resultOf(history, 'simulate_delay'));
    case 'SKU_WHY':
      return composeSku(
        resultOf(history, 'get_sku_detail'),
        resultOf(history, 'explain_sku_risk'),
      );
    case 'PRICE_BREAK':
      return composePriceBreak(resultOf(history, 'find_price_breaks'));
    case 'SUPPLIER': {
      const comparison = resultOf<SupplierComparison>(history, 'compare_suppliers');
      if (comparison) return composeComparison(comparison);
      return composeScorecard(resultOf(history, 'get_supplier_scorecard'));
    }
    case 'ANOMALY':
      return composeAnomalies(resultOf(history, 'find_anomalies'));
    case 'OPEN_ORDERS':
      return composeOrders(resultOf(history, 'get_open_orders'));
    case 'PORTFOLIO':
    default:
      return composePortfolio(resultOf(history, 'get_portfolio_summary'));
  }
}

interface BudgetResult {
  budget: number;
  totalCost: number;
  totalValue: number;
  funded: number;
  unfundedCritical: Array<{ sku: string; cost: number; qty: number }>;
  unfundedCriticalCost: number;
}

function composeBudget(result: BudgetResult | undefined): string {
  if (!result) return 'The budget simulation did not return a result.';
  if (result.unfundedCritical.length === 0) {
    return `At a ${result.budget} budget, every critical SKU is funded. The plan costs ${result.totalCost} for ${result.funded} lines.`;
  }
  const options = result.unfundedCritical
    .slice(0, 4)
    .map((line) => `${line.sku} at ${line.cost}`)
    .join(', ');
  return `At a ${result.budget} budget, the engine funds ${result.funded} lines for ${result.totalCost} and leaves critical SKUs unfunded. The cheapest options for those critical lines total ${result.unfundedCriticalCost}: ${options}.`;
}

interface DelayResult {
  supplierName: string;
  days: number;
  affectedCount: number;
  newCriticalCount: number;
  newCritical: Array<{ sku: string; daysOfCover: number; shortfallDays: number; riskAfter: string }>;
}

function composeDelay(result: DelayResult | undefined): string {
  if (!result) return 'The delay simulation did not return a result.';
  if (result.newCriticalCount === 0) {
    return `If ${result.supplierName} slips ${result.days} days, ${result.affectedCount} SKUs are affected and none turn critical.`;
  }
  const lines = result.newCritical
    .slice(0, 5)
    .map((line) => `${line.sku} short by ${line.shortfallDays} days`)
    .join(', ');
  return `If ${result.supplierName} slips ${result.days} days, ${result.affectedCount} SKUs are affected and ${result.newCriticalCount} turn critical: ${lines}.`;
}

interface SkuDetail {
  sku: string;
  name: string;
  risk: string;
  daysOfCover: number;
  velocity: number;
  stockPosition: number;
  reorderPoint: number;
  leadTimeLearnedDays: number;
  suggestedQty: number;
  orderValue: number;
  supplierName: string;
  reasons: string[];
}

interface SkuRisk {
  risk: string;
  reasons: string[];
  facts: {
    daysOfCover: number;
    velocity: number;
    reorderPoint: number;
    stockPosition: number;
    leadTimeLearnedDays: number;
    revenueAtRisk: number;
  };
}

function composeSku(detail: SkuDetail | undefined, risk: SkuRisk | undefined): string {
  if (!detail) return 'The SKU lookup did not return a result.';
  const reasons = (risk?.reasons ?? detail.reasons).slice(0, 3).join('; ');
  const revenue = risk ? ` Revenue at risk is ${risk.facts.revenueAtRisk}.` : '';
  return `${detail.sku} ${detail.name} is ${detail.risk}. Cover is ${detail.daysOfCover} days against a learned lead time of ${detail.leadTimeLearnedDays} days. Velocity is ${detail.velocity} units per day with a stock position of ${detail.stockPosition} against a reorder point of ${detail.reorderPoint}.${revenue} The engine suggests ${detail.suggestedQty} units from ${detail.supplierName} for ${detail.orderValue}. Reasons: ${reasons}.`;
}

interface PriceBreakResult {
  sku: string;
  basePrice: number;
  bestTierQuantity: number | null;
  bestNetBenefit: number | null;
  options: Array<{
    tierQuantity: number;
    unitPrice: number;
    netBenefit: number;
    orderCost: number;
    recommended: boolean;
  }>;
}

function composePriceBreak(result: PriceBreakResult | undefined): string {
  if (!result) return 'The price-break check did not return a result.';
  if (result.bestTierQuantity === null) {
    return `${result.sku} has a base price of ${result.basePrice}. No quantity tier pays for itself after holding cost at the current demand.`;
  }
  const option = result.options.find((candidate) => candidate.recommended);
  const detail = option
    ? ` The tier order costs ${option.orderCost} at a unit price of ${option.unitPrice}.`
    : '';
  return `${result.sku} has a base price of ${result.basePrice}. The best tier is ${result.bestTierQuantity} units, worth a net benefit of ${result.bestNetBenefit} after holding cost.${detail}`;
}

interface RankedSupplier {
  supplierId: string;
  supplierName: string;
  landedCost: number;
  leadTimeDays: number;
  onTimeRate: number;
  fillRate: number;
  score: number;
}

interface SupplierComparison {
  sku: string;
  primary: RankedSupplier | null;
  backup: RankedSupplier | null;
  ranked: RankedSupplier[];
}

function composeComparison(result: SupplierComparison): string {
  if (!result.primary) return `${result.sku} has no eligible supplier.`;
  const primary = result.primary;
  const backup = result.backup
    ? ` The backup is ${result.backup.supplierName} at landed cost ${result.backup.landedCost} with lead time ${result.backup.leadTimeDays} days.`
    : '';
  return `For ${result.sku}, ${primary.supplierName} is the best source at landed cost ${primary.landedCost}, lead time ${primary.leadTimeDays} days, on-time rate ${primary.onTimeRate} and fill rate ${primary.fillRate}.${backup}`;
}

interface ScorecardResult {
  supplierName: string;
  deliveries: number;
  onTimeRate: number;
  fillRate: number;
  averageLeadDays: number;
  leadVariabilityDays: number;
  reliabilityScore: number;
}

function composeScorecard(result: ScorecardResult | undefined): string {
  if (!result) return 'The supplier scorecard did not return a result.';
  return `${result.supplierName} has ${result.deliveries} deliveries, an on-time rate of ${result.onTimeRate}, a fill rate of ${result.fillRate}, an average lead time of ${result.averageLeadDays} days and lead-time variability of ${result.leadVariabilityDays} days. The stored reliability score is ${result.reliabilityScore}.`;
}

interface AnomalyResult {
  flagCount: number;
  scanned: number;
  flags: Array<{
    sku: string;
    type: string;
    date: string;
    value: number;
    reference: number;
    detail: string;
  }>;
}

function composeAnomalies(result: AnomalyResult | undefined): string {
  if (!result) return 'The anomaly scan did not return a result.';
  if (result.flagCount === 0) return `No anomalies across ${result.scanned} SKUs.`;
  const newest = result.flags[0];
  const others = result.flags
    .slice(1, 3)
    .map((flag) => `${flag.type} on ${flag.sku}`)
    .join(', ');
  const tail = others ? ` Also flagged: ${others}.` : '';
  return `${result.flagCount} anomalies across ${result.scanned} SKUs. The newest is ${newest.type} on ${newest.sku} at ${newest.date}, value ${newest.value} against reference ${newest.reference}.${tail}`;
}

interface OrdersResult {
  openCount: number;
  lateCount: number;
  orders: Array<{
    poNumber: string;
    supplierName: string;
    status: string;
    expectedDelivery: string;
    totalValue: number;
    daysLate: number;
  }>;
}

function composeOrders(result: OrdersResult | undefined): string {
  if (!result) return 'The open-order lookup did not return a result.';
  if (result.openCount === 0) return 'No purchase orders are open.';
  const late = result.orders.filter((order) => order.daysLate > 0);
  if (late.length > 0) {
    const first = late[0];
    return `${result.openCount} open purchase orders, ${result.lateCount} past the expected date. ${first.poNumber} from ${first.supplierName} is ${first.daysLate} days late on a ${first.totalValue} order.`;
  }
  const first = result.orders[0];
  return `${result.openCount} open purchase orders, none past the expected date. Next due is ${first.poNumber} from ${first.supplierName} on ${first.expectedDelivery}.`;
}

interface SummaryResult {
  skuCount: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  capitalRequired: number;
  inventoryValue: number;
  revenueAtRisk: number;
  stockoutNow: number;
}

function composePortfolio(result: SummaryResult | undefined): string {
  if (!result) return 'The portfolio summary did not return a result.';
  return `The portfolio has ${result.critical} critical, ${result.high} high and ${result.medium} medium-risk SKUs out of ${result.skuCount}. Capital required is ${result.capitalRequired}; inventory value is ${result.inventoryValue} and revenue at risk is ${result.revenueAtRisk}. ${result.stockoutNow} SKUs are out of stock now.`;
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

function resultOf<T>(history: AgentStep[], tool: string): T | undefined {
  for (let index = history.length - 1; index >= 0; index--) {
    const step = history[index];
    if (step.phase === 'act' && step.tool === tool && step.result !== undefined) {
      return step.result as T;
    }
  }
  return undefined;
}

function matchSupplier(question: string, suppliers: string[]): string | undefined {
  const lower = question.toLowerCase();
  return [...suppliers]
    .sort((a, b) => b.length - a.length)
    .find((name) => name.length > 2 && lower.includes(name.toLowerCase()));
}

function matchDays(question: string): number | undefined {
  const explicit = question.match(/(\d{1,2})\s*(?:day|days)/i);
  if (explicit) return clamp(Number(explicit[1]), 1, 60);
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  const word = question.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  return word ? words[word[1].toLowerCase()] : undefined;
}

function matchBudget(question: string): number | undefined {
  const anchored = question.match(
    /(?:budget|cash|afford|spend|limit)[^\d]{0,24}(\d[\d,]*(?:\.\d+)?)/i,
  );
  if (anchored) return Number(anchored[1].replace(/,/g, ''));

  const currency = question.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:birr|etb)/i);
  if (currency) return Number(currency[1].replace(/,/g, ''));

  const bare = question.replace(SKU_PATTERN, ' ').match(/\b(\d[\d,]*(?:\.\d+)?)\b/);
  return bare ? Number(bare[1].replace(/,/g, '')) : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}
