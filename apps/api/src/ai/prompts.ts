import type { Policy, PortfolioSummary, ProductAnalysis, SupplierOrderPlan } from '@stockpilot/core';
import type { CommandIntent } from './ai.schemas';

// ---------------------------------------------------------------------------
// Prompt fragments
// ---------------------------------------------------------------------------

export const PROCUREMENT_SYSTEM = `You are StockPilot, the inventory and procurement analyst for a small retailer.

The replenishment engine has already done every calculation deterministically. Your job is judgement and communication, not arithmetic.

HARD RULES
- Never invent, recalculate or estimate a quantity, price, date, SKU or supplier name. Use only values present in the context JSON.
- Never claim an email was sent or an order placed. Everything you write is a draft awaiting human approval.
- Prefer specifics: SKU codes, days of cover, currency amounts that already appear in the context.
- Be calm and operational. No hype, no emoji, no filler.
- If the context does not contain something, omit it rather than guessing.
- Reply with valid JSON only. No markdown fences, no commentary outside the JSON.`;

export const ROUTER_SYSTEM = `You are the command router for StockPilot, an inventory and procurement agent.

Map the user's natural-language instruction to exactly one intent:
- RUN_ANALYSIS: analyse inventory, find shortages, recommend replenishment, draft purchase orders and supplier emails for approval. This is the default for "handle shortages", "run the check", "what should I order".
- FOLLOW_UP_DELAYS: chase suppliers about purchase orders that are already late.
- PRODUCT_QUESTION: answer a question about one specific product; requires a SKU.
- DAILY_REPORT: summarise yesterday/today's inventory performance without drafting new orders.

Rules:
- Never extract or change quantities. Order quantities are computed by the backend.
- Only return a SKU if the user named one, or if exactly one product is obviously implied.
- "sku" is null when no product is named.
- confidence is your certainty from 0 to 1.
- Reply with valid JSON only.`;

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const money = (value: number): string =>
  `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;

const number = (value: number, digits = 1): string =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value);

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

export function portfolioPrompt(input: {
  summary: PortfolioSummary;
  policy: Policy;
  today: string;
  company: string;
  ownerName: string;
  focus: ProductAnalysis[];
  plans: SupplierOrderPlan[];
  delayedOrders: Array<{ poNumber: string; supplierName: string; daysLate: number; expectedDelivery: string }>;
  fastMovers: Array<{ sku: string; name: string; units7: number; revenue7: number; trendPct: number }>;
}): string {
  const focus = input.focus.map((a) => ({
    sku: a.sku,
    name: a.name,
    category: a.category,
    risk: a.risk,
    abcClass: a.abcClass,
    currentStock: a.currentStock,
    onOrder: a.onOrder,
    velocityPerDay: a.velocity,
    daysOfCover: a.daysOfCover,
    leadTimeDays: a.leadTimeDays,
    reorderPoint: a.reorderPoint,
    targetStock: a.targetStock,
    suggestedQty: a.suggestedQty,
    orderValue: a.orderValue,
    revenueAtRisk: a.revenueAtRisk,
    projectedStockoutDate: a.projectedStockoutDate,
    trendPct: a.trendPct,
    confidence: a.confidence,
  }));

  return `Analyse this replenishment run for ${input.company} on ${input.today}.

CONTEXT JSON
${JSON.stringify(
  {
    portfolio: input.summary,
    policy: input.policy,
    focusSkus: focus,
    draftOrders: input.plans.map((plan) => ({
      supplier: plan.supplier.name,
      lines: plan.lines.length,
      totalValue: plan.totalValue,
      expectedDelivery: plan.expectedDelivery,
      belowMinOrderValue: plan.belowMinOrderValue,
    })),
    delayedOrders: input.delayedOrders,
    fastMovers: input.fastMovers,
  },
  null,
  2,
)}

Write for a busy owner who will approve or reject the draft orders in one sitting.

Return JSON with:
- headline: one sentence, under 90 characters, the single most important thing right now.
- narrative: 3-5 sentences explaining what is happening and why it matters. Reference only context numbers.
- focusOrder: array of SKUs from focusSkus, most urgent first. Use only SKUs present in the context.
- risks: 2-4 short bullets about exposure (stockouts, delayed suppliers, dead stock, cash).
- actions: 2-4 short imperative bullets the owner should take.`;
}

export function supplierEmailsPrompt(input: {
  ownerName: string;
  company: string;
  today: string;
  orders: Array<{
    poNumber: string;
    supplierName: string;
    supplierEmail: string;
    contactName?: string;
    expectedDelivery: string;
    totalValue: number;
    notes?: string;
    lines: Array<{ sku: string; name: string; quantity: number; unit: string; unitCost: number; lineTotal: number }>;
  }>;
}): string {
  return `Draft purchase-order emails for ${input.company}. Today is ${input.today}. Sign as ${input.ownerName}.

CONTEXT JSON
${JSON.stringify(input.orders, null, 2)}

For each order, write a short, professional email to the supplier:
- subject: include the PO number and company name.
- body: greeting, one sentence of context, the line items as a plain-text list (SKU, name, quantity + unit), total value, requested delivery date, and a request to confirm receipt and availability.
- Use exactly the quantities, prices and dates from the context. Do not add items, discounts or lead times.
- Plain text, no markdown tables. Keep it under 220 words.
- If the order is below the supplier's minimum, do not mention it.

Return JSON: { "emails": [{ "poNumber", "subject", "body" }] } with one entry per order, reusing the exact poNumber strings.`;
}

export function followUpEmailsPrompt(input: {
  ownerName: string;
  company: string;
  today: string;
  orders: Array<{
    poNumber: string;
    supplierName: string;
    supplierEmail: string;
    expectedDelivery: string;
    daysLate: number;
    totalValue: number;
    lines: Array<{ sku: string; name: string; quantity: number; unit: string }>;
  }>;
}): string {
  return `Write polite but firm delivery-chase emails for ${input.company}. Today is ${input.today}. Sign as ${input.ownerName}.

CONTEXT JSON
${JSON.stringify(input.orders, null, 2)}

For each late purchase order:
- subject: reference the PO number and "delivery status".
- body: state the PO number and original expected delivery date, note how many days late it is, ask for a confirmed dispatch date, and flag that the stock is needed. Keep it under 150 words, plain text, professional, not aggressive.
- Use only the dates and quantities in the context.

Return JSON: { "emails": [{ "poNumber", "subject", "body" }] } with one entry per order.`;
}

export function dailyReportPrompt(input: {
  ownerName: string;
  company: string;
  today: string;
  summary: PortfolioSummary;
  focus: Array<Pick<ProductAnalysis, 'sku' | 'name' | 'risk' | 'daysOfCover' | 'suggestedQty' | 'orderValue' | 'projectedStockoutDate'>>;
  plans: Array<{ supplierName: string; poNumber: string; totalValue: number; lines: number; expectedDelivery: string }>;
  delayedOrders: Array<{ poNumber: string; supplierName: string; daysLate: number }>;
  aiMode: 'gemini' | 'template';
}): string {
  return `Write the daily inventory report for ${input.company} on ${input.today}, addressed to ${input.ownerName}.

CONTEXT JSON
${JSON.stringify(
  {
    summary: input.summary,
    prioritySkus: input.focus,
    draftOrders: input.plans,
    delayedOrders: input.delayedOrders,
  },
  null,
  2,
)}

Return JSON: { "title": "short report title including the date", "markdown": "..." }.
The markdown must contain, in order:
1. A two-sentence executive summary.
2. "## Today at a glance" — a compact bullet list of the portfolio KPIs.
3. "## Act now" — the priority SKUs, each with days of cover, suggested quantity and the reason in one line.
4. "## Orders drafted" — supplier, PO number, line count, value, expected delivery.
5. "## Supplier watchlist" — late orders only; say "No late orders." if empty.
6. "## Notes" — one or two sentences of judgement, including any data-confidence caveat.

Do not invent numbers. Do not claim anything was sent. Keep it under 450 words.`;
}

export function productPrompt(input: {
  today: string;
  analysis: ProductAnalysis;
}): string {
  const a = input.analysis;
  return `Explain this product's inventory position to the owner on ${input.today}.

CONTEXT JSON
${JSON.stringify(
  {
    sku: a.sku,
    name: a.name,
    category: a.category,
    unit: a.unit,
    risk: a.risk,
    abcClass: a.abcClass,
    currentStock: a.currentStock,
    onOrder: a.onOrder,
    velocityPerDay: a.velocity,
    daysOfCover: a.daysOfCover,
    leadTimeDays: a.leadTimeDays,
    reorderPoint: a.reorderPoint,
    targetStock: a.targetStock,
    suggestedQty: a.suggestedQty,
    orderValue: a.orderValue,
    revenueAtRisk: a.revenueAtRisk,
    projectedStockoutDate: a.projectedStockoutDate,
    trendPct: a.trendPct,
    confidence: a.confidence,
    supplier: a.supplier.name,
    engineReasons: a.reasons,
  },
  null,
  2,
)}

Return JSON: { "explanation": "3-4 sentences a non-technical owner can act on", "actions": ["up to 3 short imperative next steps"] }.
Explain the why, not just the number. Never change the suggested quantity.`;
}

export function commandPrompt(input: {
  text: string;
  today: string;
  skuHints: string[];
  pendingApprovals: number;
  openPurchaseOrders: number;
}): string {
  return `Route this instruction. Today is ${input.today}.

User instruction: "${input.text}"

Known SKU samples: ${input.skuHints.slice(0, 40).join(', ') || 'none'}
Pending approvals: ${input.pendingApprovals}
Open purchase orders: ${input.openPurchaseOrders}

Return JSON: { "intent": "...", "sku": "..." | null, "confidence": 0.0-1.0, "interpretation": "one short sentence describing what you will do" }.`;
}

// ---------------------------------------------------------------------------
// Deterministic template fallbacks (used when Gemini is unavailable)
// ---------------------------------------------------------------------------

export function templatePortfolioExplanation(input: {
  summary: PortfolioSummary;
  plans: SupplierOrderPlan[];
  focus: ProductAnalysis[];
  delayedOrders: Array<{ poNumber: string; supplierName: string; daysLate: number }>;
}): {
  headline: string;
  narrative: string;
  focusOrder: string[];
  risks: string[];
  actions: string[];
} {
  const s = input.summary;
  const focus = input.focus.slice(0, 8);
  const headline = s.criticalCount
    ? `${s.criticalCount} SKU${s.criticalCount === 1 ? '' : 's'} will stock out before a new order can land.`
    : s.atRiskCount
      ? `${s.atRiskCount} SKUs are inside the risk horizon; ${money(s.capitalRequired)} of replenishment is ready to approve.`
      : 'Inventory is within policy. No replenishment needs approval today.';

  const narrative = [
    `Across ${s.skuCount} active SKUs you hold ${money(s.inventoryValue)} of stock at cost, covering roughly ${number(s.coverageDays, 0)} days of demand.`,
    `${s.criticalCount} SKUs are critical, ${s.highCount} high and ${s.mediumCount} medium risk; projected revenue exposure during supplier lead time is ${money(s.projectedRevenueAtRisk)}.`,
    `The engine drafted ${input.plans.length} purchase order${input.plans.length === 1 ? '' : 's'} worth ${money(s.capitalRequired)} for ${s.unitsToOrder} units.`,
    input.delayedOrders.length
      ? `${input.delayedOrders.length} supplier order${input.delayedOrders.length === 1 ? ' is' : 's are'} already late and should be chased before new orders are confirmed.`
      : 'No open supplier orders are late.',
  ].join(' ');

  const risks: string[] = [];
  if (s.criticalCount) risks.push(`${s.criticalCount} critical SKUs with less cover than supplier lead time.`);
  if (s.stockoutNow) risks.push(`${s.stockoutNow} SKUs are already out of stock.`);
  if (input.delayedOrders.length) risks.push(`${input.delayedOrders.length} late deliveries are compounding stock risk.`);
  if (s.deadStockCount) risks.push(`${s.deadStockCount} SKUs hold stock with no sales in 30 days.`);
  if (s.projectedRevenueAtRisk) risks.push(`${money(s.projectedRevenueAtRisk)} of revenue exposed during lead time.`);

  const actions: string[] = [];
  if (s.capitalRequired) actions.push(`Approve the ${money(s.capitalRequired)} replenishment batch.`);
  if (input.delayedOrders.length) actions.push('Chase late suppliers for confirmed dispatch dates.');
  if (s.deadStockCount) actions.push('Mark down or clear dead stock to release cash.');
  actions.push('Review the top 3 critical SKUs before the next delivery window.');

  return {
    headline,
    narrative,
    focusOrder: focus.map((a) => a.sku),
    risks: risks.slice(0, 4),
    actions: actions.slice(0, 4),
  };
}

export function templateSupplierEmail(input: {
  ownerName: string;
  company: string;
  poNumber: string;
  supplierName: string;
  contactName?: string;
  expectedDelivery: string;
  totalValue: number;
  notes?: string;
  lines: Array<{ sku: string; name: string; quantity: number; unit: string; unitCost: number; lineTotal: number }>;
}): { subject: string; body: string } {
  const greeting = input.contactName ? `Dear ${input.contactName},` : `Hello ${input.supplierName} team,`;
  const items = input.lines
    .map(
      (line) =>
        `  - ${line.sku} · ${line.name} · ${number(line.quantity, 0)} ${line.unit} @ ${money(line.unitCost)} = ${money(line.lineTotal)}`,
    )
    .join('\n');

  return {
    subject: `Purchase order ${input.poNumber} — ${input.company}`,
    body: `${greeting}

Please find our purchase order ${input.poNumber} below.

${items}

Order total: ${money(input.totalValue)}
Requested delivery: ${input.expectedDelivery}

Kindly confirm receipt, availability and the dispatch date. If any line cannot be supplied in full, please tell us the best partial quantity and the next available date.

${input.notes ? `${input.notes}\n\n` : ''}Best regards,
${input.ownerName}
${input.company}`,
  };
}

export function templateFollowUpEmail(input: {
  ownerName: string;
  company: string;
  poNumber: string;
  supplierName: string;
  expectedDelivery: string;
  daysLate: number;
  lines: Array<{ sku: string; name: string; quantity: number; unit: string }>;
}): { subject: string; body: string } {
  return {
    subject: `Delivery status for ${input.poNumber} — ${input.daysLate} day${input.daysLate === 1 ? '' : 's'} overdue`,
    body: `Hello ${input.supplierName} team,

Our purchase order ${input.poNumber} was expected on ${input.expectedDelivery} and is now ${input.daysLate} day${input.daysLate === 1 ? '' : 's'} overdue.

The order covers ${input.lines.length} line${input.lines.length === 1 ? '' : 's'}, including ${input.lines
      .slice(0, 3)
      .map((line) => `${line.name} (${number(line.quantity, 0)} ${line.unit})`)
      .join(', ')}.

Could you confirm the dispatch date and tracking details today? We are planning around this delivery and need an accurate arrival date.

Best regards,
${input.ownerName}
${input.company}`,
  };
}

export function templateDailyReport(input: {
  company: string;
  ownerName: string;
  today: string;
  summary: PortfolioSummary;
  focus: Array<Pick<ProductAnalysis, 'sku' | 'name' | 'risk' | 'daysOfCover' | 'suggestedQty' | 'orderValue' | 'projectedStockoutDate'>>;
  plans: Array<{ supplierName: string; poNumber: string; totalValue: number; lines: number; expectedDelivery: string }>;
  delayedOrders: Array<{ poNumber: string; supplierName: string; daysLate: number }>;
}): { title: string; markdown: string } {
  const s = input.summary;
  const actNow = input.focus
    .slice(0, 6)
    .map(
      (a) =>
        `- **${a.sku} — ${a.name}** · ${a.risk.toLowerCase()} · ${number(a.daysOfCover)} days cover · order ${number(a.suggestedQty, 0)} (${money(a.orderValue)})${a.projectedStockoutDate ? ` · stockout ${a.projectedStockoutDate}` : ''}`,
    )
    .join('\n');

  const orders = input.plans.length
    ? input.plans
        .map(
          (plan) =>
            `- ${plan.supplierName} · ${plan.poNumber} · ${plan.lines} lines · ${money(plan.totalValue)} · due ${plan.expectedDelivery}`,
        )
        .join('\n')
    : '- No purchase orders drafted.';

  const watchlist = input.delayedOrders.length
    ? input.delayedOrders
        .map((order) => `- ${order.poNumber} · ${order.supplierName} · ${order.daysLate} days late`)
        .join('\n')
    : 'No late orders.';

  const markdown = `Inventory is ${s.criticalCount ? 'under pressure' : 'broadly within policy'} across ${s.skuCount} SKUs. ${money(s.capitalRequired)} of replenishment is drafted for approval, and ${money(s.projectedRevenueAtRisk)} of revenue is exposed during supplier lead time.

## Today at a glance
- Inventory value: ${money(s.inventoryValue)}
- Coverage: ${number(s.coverageDays, 0)} days
- Risk: ${s.criticalCount} critical · ${s.highCount} high · ${s.mediumCount} medium
- A-class SKUs: ${s.fastMoverCount}
- Dead stock: ${s.deadStockCount} SKUs
- Open purchase orders: ${input.plans.length} drafted today

## Act now
${actNow || '- No SKU needs action today.'}

## Orders drafted
${orders}

## Supplier watchlist
${watchlist}

## Notes
Quantities are produced by the deterministic reorder engine (lead time + review cycle + safety stock). ${input.company} should approve or reject the batch before emails are released.`;

  return { title: `Daily inventory report — ${input.today}`, markdown };
}

export function templateProductExplanation(analysis: ProductAnalysis): {
  explanation: string;
  actions: string[];
} {
  return {
    explanation: `${analysis.name} (${analysis.sku}) is ${analysis.risk.toLowerCase()} risk. ${analysis.reasons[0]} ${analysis.reasons[2] ?? ''} The engine suggests ordering ${number(analysis.suggestedQty, 0)} ${analysis.unit} from ${analysis.supplier.name} to restore cover.`,
    actions: analysis.suggestedQty
      ? [
          `Approve ${number(analysis.suggestedQty, 0)} ${analysis.unit} from ${analysis.supplier.name}.`,
          analysis.projectedStockoutDate
            ? `Treat ${analysis.projectedStockoutDate} as the stockout date.`
            : 'Review the replenishment at the next cycle.',
        ]
      : ['No order needed; monitor at the next cycle.'],
  };
}

export function templateCommandIntent(text: string, skuHints: string[]): CommandIntent {
  const lower = text.toLowerCase();
  const skuMatch = text.match(/\b[A-Z]{2,5}-\d{3,6}\b/);
  const sku = skuMatch?.[0] ?? null;

  if (/\b(delay|late|overdue|chase|follow.?up)\b/.test(lower)) {
    return { intent: 'FOLLOW_UP_DELAYS', sku: null, confidence: 0.82, interpretation: 'Check late purchase orders and draft supplier follow-ups.' };
  }
  if (/\b(report|summar|brief)\b/.test(lower) && !/\b(order|shortage|stockout|replenish)\b/.test(lower)) {
    return { intent: 'DAILY_REPORT', sku: null, confidence: 0.78, interpretation: 'Prepare a daily inventory report.' };
  }
  if (/\b(explain|why|tell me about|status of|how is|what about)\b/.test(lower) && sku) {
    return { intent: 'PRODUCT_QUESTION', sku, confidence: 0.86, interpretation: `Explain the position for ${sku}.` };
  }
  if (/\b(order|shortage|stockout|replenish|restock|buy|purchase|handle)\b/.test(lower)) {
    return { intent: 'RUN_ANALYSIS', sku: null, confidence: 0.88, interpretation: 'Run a full replenishment analysis and prepare purchase orders for approval.' };
  }
  return {
    intent: 'RUN_ANALYSIS',
    sku: null,
    confidence: 0.5,
    interpretation: `Treating this as a full inventory check (${skuHints.length} SKUs monitored).`,
  };
}
