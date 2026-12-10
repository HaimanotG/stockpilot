import { Injectable } from '@nestjs/common';
import {
  addDays,
  diffDays,
  findAnomalies,
  findPriceBreaks,
  landedUnitCost,
  optimiseBudget,
  planPurchaseOrders,
  rankSuppliers,
  ratesFromDeliveries,
  replayBacktest,
  riskOf,
  type AnomalyFlag,
  type PortfolioSummary,
  type ProductAnalysis,
  type RankedSupplier,
  type SupplierCandidate,
  type SupplierOrderPlan,
} from '@stockpilot/core';
import { z } from 'zod';
import { AiService, type SupplierEmailInput } from '../ai/ai.service';
import { AnalysisService } from '../analysis/analysis.service';
import { budgetCandidates } from '../analysis/budget';
import { todayKey } from '../common/dates';
import { nextPoNumber } from '../common/po-number';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { ToolRegistry, type ToolClass, type ToolContext, type ToolDefinition } from '@stockpilot/agent';

/**
 * The 27 typed tools of SRS §5.3, registered against `@stockpilot/agent`.
 *
 * Read tools (R) wrap the engine and the database and return numbers the model
 * may cite. Draft tools (D) create internal records: POs, emails, approvals.
 * External tools (X) are never called by the model directly; the runtime's
 * policy gate decides whether an approval or a level-3 execution happens.
 */

type Define = (
  name: string,
  toolClass: ToolClass,
  description: string,
  args: z.ZodTypeAny,
  result: z.ZodTypeAny,
  handler: (args: any, context: ToolContext) => any,
) => ToolDefinition<any, any>;

const define: Define = (name, toolClass, description, args, result, handler) => ({
  name,
  class: toolClass,
  description,
  args,
  result,
  handler,
});

const analyticsSchema = z.object({
  sku: z.string(),
  name: z.string(),
  risk: z.string(),
  abcClass: z.string(),
  daysOfCover: z.number(),
  velocity: z.number(),
  suggestedQty: z.number(),
  orderValue: z.number(),
  leadTimeDays: z.number(),
  currentStock: z.number(),
  onOrder: z.number(),
  supplierName: z.string(),
});

const flagSchema = z.object({
  sku: z.string(),
  type: z.string(),
  date: z.string(),
  value: z.number(),
  reference: z.number(),
  z: z.number().optional(),
  detail: z.string(),
});

const rankSchema = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  landedCost: z.number(),
  leadTimeDays: z.number(),
  onTimeRate: z.number(),
  fillRate: z.number(),
  moq: z.number(),
  score: z.number(),
});

function summaryResult(summary: PortfolioSummary) {
  return {
    skuCount: summary.skuCount,
    critical: summary.criticalCount,
    high: summary.highCount,
    medium: summary.mediumCount,
    low: summary.lowCount,
    capitalRequired: summary.capitalRequired,
    inventoryValue: summary.inventoryValue,
    stockoutNow: summary.stockoutNow,
    atRiskCount: summary.atRiskCount,
    unitsToOrder: summary.unitsToOrder,
    revenueAtRisk: summary.projectedRevenueAtRisk,
    deadStockCount: summary.deadStockCount,
  };
}

function card(analysis: ProductAnalysis) {
  return {
    sku: analysis.sku,
    name: analysis.name,
    risk: analysis.risk,
    abcClass: analysis.abcClass,
    daysOfCover: analysis.daysOfCover,
    velocity: analysis.velocity,
    suggestedQty: analysis.suggestedQty,
    orderValue: analysis.orderValue,
    leadTimeDays: analysis.leadTimeDays,
    currentStock: analysis.currentStock,
    onOrder: analysis.onOrder,
    supplierName: analysis.supplier.name,
  };
}

@Injectable()
export class AgentToolsService {
  private cachedRegistry: ToolRegistry | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
    private readonly ai: AiService,
    private readonly integrations: IntegrationsService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
  ) {}

  /** Built lazily so Nest can construct the service without a DB round-trip. */
  registry(): ToolRegistry {
    if (!this.cachedRegistry) this.cachedRegistry = this.build();
    return this.cachedRegistry;
  }

  private build(): ToolRegistry {
    const registry = new ToolRegistry();
    for (const tool of this.tools()) registry.register(tool);
    return registry;
  }

  private tools(): ToolDefinition<any, any>[] {
    return [
      // ---- Read ----------------------------------------------------------
      define(
        'get_portfolio_summary',
        'R',
        'Risk counts, capital required, inventory value and revenue at risk for the whole portfolio.',
        z.object({ force: z.boolean().optional() }),
        z.object({
          skuCount: z.number(),
          critical: z.number(),
          high: z.number(),
          medium: z.number(),
          low: z.number(),
          capitalRequired: z.number(),
          inventoryValue: z.number(),
          stockoutNow: z.number(),
          atRiskCount: z.number(),
          unitsToOrder: z.number(),
          revenueAtRisk: z.number(),
          deadStockCount: z.number(),
        }),
        async (args) => {
          const portfolio = await this.analysis.getPortfolio(args.force === true);
          return summaryResult(portfolio.summary);
        },
      ),
      define(
        'list_at_risk_skus',
        'R',
        'Ranked SKUs by risk, category, supplier or free-text search.',
        z.object({
          risk: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).optional(),
          supplierId: z.string().optional(),
          category: z.string().optional(),
          query: z.string().optional(),
          limit: z.number().int().min(1).max(100).optional(),
        }),
        z.object({ items: z.array(analyticsSchema), total: z.number() }),
        async (args) => {
          const portfolio = await this.analysis.getPortfolio();
          const query = args.query?.toLowerCase();
          const items = portfolio.analyses
            .filter((analysis) => !args.risk || analysis.risk === args.risk)
            .filter((analysis) => !args.supplierId || analysis.supplier.id === args.supplierId)
            .filter((analysis) => !args.category || analysis.category === args.category)
            .filter(
              (analysis) =>
                !query ||
                analysis.sku.toLowerCase().includes(query) ||
                analysis.name.toLowerCase().includes(query),
            )
            .sort((a, b) => b.urgencyScore - a.urgencyScore)
            .slice(0, args.limit ?? 20)
            .map(card);
          return { items, total: items.length };
        },
      ),
      define(
        'get_sku_detail',
        'R',
        'Demand, cover, stock position and learned lead time for one SKU.',
        z.object({ sku: z.string() }),
        z.object({
          sku: z.string(),
          name: z.string(),
          category: z.string(),
          risk: z.string(),
          abcClass: z.string(),
          currentStock: z.number(),
          onOrder: z.number(),
          stockPosition: z.number(),
          velocity: z.number(),
          daysOfCover: z.number(),
          reorderPoint: z.number(),
          targetStock: z.number(),
          safetyStockUnits: z.number(),
          leadTimeLearnedDays: z.number(),
          leadTimePromisedDays: z.number(),
          censoredDays7: z.number(),
          suggestedQty: z.number(),
          orderValue: z.number(),
          supplierName: z.string(),
          reasons: z.array(z.string()),
        }),
        async (args) => {
          const analysis = await this.analysis.getAnalysisBySku(args.sku);
          return {
            sku: analysis.sku,
            name: analysis.name,
            category: analysis.category,
            risk: analysis.risk,
            abcClass: analysis.abcClass,
            currentStock: analysis.currentStock,
            onOrder: analysis.onOrder,
            stockPosition: analysis.stockPosition,
            velocity: analysis.velocity,
            daysOfCover: analysis.daysOfCover,
            reorderPoint: analysis.reorderPoint,
            targetStock: analysis.targetStock,
            safetyStockUnits: analysis.safetyStockUnits,
            leadTimeLearnedDays: analysis.leadTimeLearnedDays,
            leadTimePromisedDays: analysis.leadTimePromisedDays,
            censoredDays7: analysis.censoredDays7,
            suggestedQty: analysis.suggestedQty,
            orderValue: analysis.orderValue,
            supplierName: analysis.supplier.name,
            reasons: analysis.reasons,
          };
        },
      ),
      define(
        'explain_sku_risk',
        'R',
        'The structured facts behind a risk class, for narration.',
        z.object({ sku: z.string() }),
        z.object({
          sku: z.string(),
          risk: z.string(),
          reasons: z.array(z.string()),
          facts: z.object({
            daysOfCover: z.number(),
            velocity: z.number(),
            reorderPoint: z.number(),
            stockPosition: z.number(),
            leadTimeLearnedDays: z.number(),
            revenueAtRisk: z.number(),
          }),
        }),
        async (args) => {
          const analysis = await this.analysis.getAnalysisBySku(args.sku);
          return {
            sku: analysis.sku,
            risk: analysis.risk,
            reasons: analysis.reasons,
            facts: {
              daysOfCover: analysis.daysOfCover,
              velocity: analysis.velocity,
              reorderPoint: analysis.reorderPoint,
              stockPosition: analysis.stockPosition,
              leadTimeLearnedDays: analysis.leadTimeLearnedDays,
              revenueAtRisk: analysis.revenueAtRisk,
            },
          };
        },
      ),
      define(
        'simulate_order',
        'R',
        'Effect of a given order quantity on cover, cost and risk for one SKU.',
        z.object({ sku: z.string(), quantity: z.number().int().min(1) }),
        z.object({
          sku: z.string(),
          quantity: z.number(),
          cost: z.number(),
          coverBeforeDays: z.number(),
          coverAfterDays: z.number(),
          riskBefore: z.string(),
          riskAfter: z.string(),
        }),
        async (args) => {
          const analysis = await this.analysis.getAnalysisBySku(args.sku);
          const demand = analysis.velocity > 0 ? analysis.velocity : 0;
          const coverAfter = demand > 0 ? (analysis.stockPosition + args.quantity) / demand : 0;
          return {
            sku: analysis.sku,
            quantity: args.quantity,
            cost: round2(args.quantity * analysis.unitCost),
            coverBeforeDays: analysis.daysOfCover,
            coverAfterDays: round2(coverAfter),
            riskBefore: analysis.risk,
            riskAfter: riskOf(coverAfter, analysis.leadTimeLearnedDays),
          };
        },
      ),
      define(
        'simulate_delay',
        'R',
        'Which SKUs turn critical if a supplier slips by N days.',
        z.object({
          supplierId: z.string().optional(),
          supplierName: z.string().optional(),
          days: z.number().int().min(1).max(60),
        }),
        z.object({
          supplierId: z.string(),
          supplierName: z.string(),
          days: z.number(),
          affectedSkus: z.array(z.string()),
          affectedCount: z.number(),
          newCritical: z.array(
            z.object({
              sku: z.string(),
              daysOfCover: z.number(),
              shortfallDays: z.number(),
              riskAfter: z.string(),
            }),
          ),
          newCriticalCount: z.number(),
        }),
        async (args) => {
          const supplier = args.supplierId
            ? await this.prisma.supplier.findUnique({ where: { id: args.supplierId } })
            : args.supplierName
              ? await this.prisma.supplier.findFirst({
                  where: { name: { contains: args.supplierName, mode: 'insensitive' } },
                })
              : null;
          if (!supplier) {
            throw new Error(
              `No supplier matched ${args.supplierId ?? args.supplierName ?? 'the request'}`,
            );
          }
          const portfolio = await this.analysis.getPortfolio();
          const affected = portfolio.analyses.filter(
            (analysis) => analysis.supplier.id === supplier.id,
          );
          const newCritical = affected
            .map((analysis) => ({
              sku: analysis.sku,
              daysOfCover: round2(analysis.daysOfCover - args.days),
              shortfallDays: round2(Math.max(0, args.days - analysis.daysOfCover)),
              riskAfter: riskOf(analysis.daysOfCover - args.days, analysis.leadTimeLearnedDays),
            }))
            .filter((line) => line.riskAfter === 'CRITICAL');
          return {
            supplierId: supplier.id,
            supplierName: supplier.name,
            days: args.days,
            affectedSkus: affected.map((analysis) => analysis.sku),
            affectedCount: affected.length,
            newCritical,
            newCriticalCount: newCritical.length,
          };
        },
      ),
      define(
        'simulate_budget',
        'R',
        'Funded and unfunded lines under a cash limit, with every unfunded critical SKU.',
        z.object({ budget: z.number().min(0) }),
        z.object({
          budget: z.number(),
          totalCost: z.number(),
          totalValue: z.number(),
          funded: z.number(),
          unfundedCritical: z.array(z.object({ sku: z.string(), cost: z.number(), qty: z.number() })),
          unfundedCriticalCost: z.number(),
        }),
        async (args) => {
          const portfolio = await this.analysis.getPortfolio();
          const lines = budgetCandidates(portfolio.analyses, portfolio.policy.reviewPeriodDays);
          const plan = optimiseBudget(lines, args.budget);
          return {
            budget: plan.budget,
            totalCost: plan.totalCost,
            totalValue: plan.totalValue,
            funded: plan.decisions.filter((decision) => decision.option !== 'skip').length,
            unfundedCritical: plan.unfundedCritical.map((decision) => ({
              sku: decision.sku,
              cost: decision.cheapestOptionCost,
              qty: decision.cheapestOptionQty,
            })),
            unfundedCriticalCost: round2(
              plan.unfundedCritical.reduce((total, decision) => total + decision.cheapestOptionCost, 0),
            ),
          };
        },
      ),
      define(
        'compare_suppliers',
        'R',
        'Landed cost, learned lead time, reliability and fill rate for each eligible supplier of a SKU.',
        z.object({ sku: z.string(), quantity: z.number().int().min(1).optional() }),
        z.object({
          sku: z.string(),
          primary: rankSchema.nullable(),
          backup: rankSchema.nullable(),
          ranked: z.array(rankSchema),
        }),
        async (args) => {
          const product = await this.prisma.product.findFirst({
            where: { sku: { equals: args.sku, mode: 'insensitive' } },
            include: { supplierProducts: { include: { supplier: true } } },
          });
          if (!product) throw new Error(`No product with SKU ${args.sku}`);
          const candidates: SupplierCandidate[] = [];
          for (const link of product.supplierProducts) {
            const deliveries = await this.prisma.supplierDelivery.findMany({
              where: { supplierId: link.supplierId },
              orderBy: { receivedAt: 'desc' },
              take: 10,
            });
            const rates = ratesFromDeliveries(
              deliveries
                .map((delivery) => ({
                  receivedAt: delivery.receivedAt.toISOString().slice(0, 10),
                  promisedDays: delivery.promisedDays,
                  actualDays: delivery.actualDays,
                  fillRate: delivery.fillRate,
                }))
                .reverse(),
            );
            candidates.push({
              supplierId: link.supplierId,
              supplierName: link.supplier.name,
              unitCost: link.unitCost,
              landedCost: landedUnitCost(link.unitCost),
              leadTimeDays: link.leadTimeDays,
              onTimeRate: rates.onTimeRate,
              fillRate: rates.fillRate,
              moq: link.moq,
            });
          }
          const choice = rankSuppliers(candidates, args.quantity ?? Number.POSITIVE_INFINITY);
          return {
            sku: product.sku,
            primary: (choice.primary as RankedSupplier | null) ?? null,
            backup: (choice.backup as RankedSupplier | null) ?? null,
            ranked: choice.ranked,
          };
        },
      ),
      define(
        'get_supplier_scorecard',
        'R',
        'On-time rate, fill rate, actual lead time and variability for one supplier.',
        z.object({
          supplierId: z.string().optional(),
          supplierName: z.string().optional(),
        }),
        z.object({
          supplierId: z.string(),
          supplierName: z.string(),
          deliveries: z.number(),
          onTimeRate: z.number(),
          fillRate: z.number(),
          averageLeadDays: z.number(),
          leadVariabilityDays: z.number(),
          reliabilityScore: z.number(),
        }),
        async (args) => {
          const supplier = args.supplierId
            ? await this.prisma.supplier.findUnique({ where: { id: args.supplierId } })
            : args.supplierName
              ? await this.prisma.supplier.findFirst({
                  where: { name: { contains: args.supplierName, mode: 'insensitive' } },
                })
              : null;
          if (!supplier) {
            throw new Error(
              `No supplier matched ${args.supplierId ?? args.supplierName ?? 'the request'}`,
            );
          }
          const deliveries = await this.prisma.supplierDelivery.findMany({
            where: { supplierId: supplier.id },
            orderBy: { receivedAt: 'desc' },
            take: 10,
          });
          const rates = ratesFromDeliveries(
            deliveries
              .map((delivery) => ({
                receivedAt: delivery.receivedAt.toISOString().slice(0, 10),
                promisedDays: delivery.promisedDays,
                actualDays: delivery.actualDays,
                fillRate: delivery.fillRate,
              }))
              .reverse(),
          );
          const actuals = deliveries.map((delivery) => delivery.actualDays);
          return {
            supplierId: supplier.id,
            supplierName: supplier.name,
            deliveries: deliveries.length,
            onTimeRate: rates.onTimeRate,
            fillRate: rates.fillRate,
            averageLeadDays: round2(average(actuals)),
            leadVariabilityDays: round2(stddev(actuals)),
            reliabilityScore: supplier.reliabilityScore,
          };
        },
      ),
      define(
        'get_open_orders',
        'R',
        'Purchase orders by status, with days late against the expected date.',
        z.object({ status: z.string().optional() }),
        z.object({
          orders: z.array(
            z.object({
              poNumber: z.string(),
              supplierName: z.string(),
              status: z.string(),
              expectedDelivery: z.string(),
              totalValue: z.number(),
              daysLate: z.number(),
            }),
          ),
          openCount: z.number(),
          lateCount: z.number(),
        }),
        async (args) => {
          const statuses = (
            args.status
              ? args.status.split(',')
              : ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED']
          ) as string[];
          const today = todayKey();
          const orders = await this.prisma.purchaseOrder.findMany({
            where: { status: { in: statuses } },
            include: { supplier: true },
            orderBy: { expectedDelivery: 'asc' },
            take: 100,
          });
          const mapped = orders.map((order) => {
            const expected = order.expectedDelivery.toISOString().slice(0, 10);
            return {
              poNumber: order.poNumber,
              supplierName: order.supplier.name,
              status: order.status,
              expectedDelivery: expected,
              totalValue: order.totalValue,
              daysLate: Math.max(0, diffDays(expected, today)),
            };
          });
          return { orders: mapped, openCount: mapped.length, lateCount: mapped.filter((order) => order.daysLate > 0).length };
        },
      ),
      define(
        'get_inbox',
        'R',
        'Unprocessed supplier messages, with the classifier intent and confidence.',
        z.object({ limit: z.number().int().min(1).max(100).optional() }),
        z.object({
          messages: z.array(
            z.object({
              id: z.string(),
              poNumber: z.string().nullable(),
              subject: z.string(),
              intent: z.string(),
              confidence: z.number(),
              suspicious: z.boolean(),
              status: z.string(),
              receivedAt: z.string(),
            }),
          ),
          note: z.string(),
        }),
        async (args) => {
          const rows = await this.prisma.inboundMessage.findMany({
            where: { status: { in: ['UNREAD', 'EXCEPTION'] } },
            orderBy: { receivedAt: 'desc' },
            take: args.limit ?? 25,
          });
          return {
            messages: rows.map((row) => ({
              id: row.id,
              poNumber: row.poNumber,
              subject: row.subject,
              intent: row.intent,
              confidence: row.confidence,
              suspicious: row.suspicious,
              status: row.status,
              receivedAt: row.receivedAt.toISOString().slice(0, 10),
            })),
            note:
              rows.length === 0
                ? 'The inbox is clear; no unprocessed supplier messages.'
                : `${rows.length} unprocessed message(s).`,
          };
        },
      ),
      define(
        'get_signals',
        'R',
        'Owner-confirmed demand multipliers and the date in force.',
        z.object({}),
        z.object({ eventMultiplier: z.number(), asOf: z.string() }),
        async () => {
          const policy = await this.settings.getPolicy();
          return { eventMultiplier: policy.eventMultiplier ?? 1, asOf: todayKey() };
        },
      ),
      define(
        'find_anomalies',
        'R',
        'Sales spikes, stock jumps and negative stock over the recent history.',
        z.object({ sku: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
        z.object({ flags: z.array(flagSchema), flagCount: z.number(), scanned: z.number() }),
        async (args) => {
          const portfolio = await this.analysis.getPortfolio();
          const snapshots = args.sku
            ? portfolio.snapshots.filter(
                (snapshot) => snapshot.sku.toLowerCase() === args.sku!.toLowerCase(),
              )
            : portfolio.snapshots;
          const flags: AnomalyFlag[] = [];
          for (const snapshot of snapshots) {
            const opening = new Map(
              (snapshot.stockHistory ?? []).map((point) => [point.date, point.onHand]),
            );
            const analysis = portfolio.analyses.find(
              (candidate) => candidate.productId === snapshot.id,
            );
            const daily = snapshot.sales.map((sale) => ({
              date: sale.date,
              quantity: sale.quantity,
              revenue: sale.revenue,
              openingStock: opening.get(sale.date),
            }));
            flags.push(
              ...findAnomalies({
                sku: snapshot.sku,
                abcClass: analysis?.abcClass,
                currentStock: snapshot.currentStock,
                daily,
              }),
            );
          }
          const limited = flags
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, args.limit ?? 50);
          return { flags: limited, flagCount: limited.length, scanned: snapshots.length };
        },
      ),
      define(
        'find_price_breaks',
        'R',
        'Quantity tiers worth reaching for one SKU, with the net saving after holding cost.',
        z.object({
          sku: z.string(),
          quantity: z.number().int().min(1).optional(),
          budget: z.number().min(0).optional(),
        }),
        z.object({
          sku: z.string(),
          basePrice: z.number(),
          bestTierQuantity: z.number().nullable(),
          bestNetBenefit: z.number().nullable(),
          options: z.array(
            z.object({
              tierQuantity: z.number(),
              unitPrice: z.number(),
              extraUnits: z.number(),
              netBenefit: z.number(),
              orderCost: z.number(),
              coverAfterDays: z.number(),
              recommended: z.boolean(),
              rejectedReason: z.string().optional(),
            }),
          ),
        }),
        async (args) => {
          const product = await this.prisma.product.findFirst({
            where: { sku: { equals: args.sku, mode: 'insensitive' } },
            include: { supplierProducts: { where: { isPrimary: true } } },
          });
          if (!product) throw new Error(`No product with SKU ${args.sku}`);
          const link = product.supplierProducts[0];
          if (!link) throw new Error(`No supplier terms for ${args.sku}`);
          const tiers = parseTiers(link.priceTiers);
          const analysis = await this.analysis.getAnalysisBySku(args.sku);
          const result = findPriceBreaks({
            q: args.quantity ?? Math.max(1, analysis.suggestedQty),
            d: analysis.velocity,
            basePrice: link.unitCost,
            tiers,
            maxCoverDays: 120,
            budget: args.budget,
          });
          return {
            sku: analysis.sku,
            basePrice: result.basePrice,
            bestTierQuantity: result.best?.tierQuantity ?? null,
            bestNetBenefit: result.best?.netBenefit ?? null,
            options: result.options,
          };
        },
      ),
      define(
        'find_transfer_options',
        'R',
        'Surplus stock in another store. Single-store demo, so there is nothing to transfer.',
        z.object({ sku: z.string() }),
        z.object({ options: z.array(z.unknown()), note: z.string() }),
        async () => ({
          options: [],
          note: 'Only one store is configured in this build, so no transfer option exists.',
        }),
      ),
      define(
        'run_backtest',
        'R',
        'Replay one SKU under the (s,S) policy and the 7/14-day baseline.',
        z.object({ sku: z.string(), days: z.number().int().min(14).max(180).optional() }),
        z.object({
          sku: z.string(),
          days: z.number(),
          engineFillRate: z.number(),
          baselineFillRate: z.number(),
          engineStockoutDays: z.number(),
          baselineStockoutDays: z.number(),
          engineInventoryValue: z.number(),
          baselineInventoryValue: z.number(),
          capitalFreed: z.number(),
          revenueProtected: z.number(),
        }),
        async (args) => {
          const portfolio = await this.analysis.getPortfolio();
          const analysis = await this.analysis.getAnalysisBySku(args.sku);
          const snapshot = portfolio.snapshots.find(
            (candidate) => candidate.id === analysis.productId,
          );
          if (!snapshot) throw new Error(`No history for ${args.sku}`);
          const window = Math.min(args.days ?? 90, snapshot.sales.length);
          const demand = snapshot.sales.slice(-window).map((sale) => sale.quantity);
          const report = replayBacktest({
            sku: analysis.sku,
            demand,
            startStock: Math.max(0, analysis.currentStock),
            unitCost: analysis.unitCost,
            unitPrice: analysis.unitPrice,
            packSize: snapshot.packSize,
            moq: snapshot.moq,
            leadTimeDays: Math.max(1, Math.round(analysis.leadTimeLearnedDays)),
            sigmaLeadDays: analysis.sigmaLeadDays,
            policy: {
              reviewPeriodDays: portfolio.policy.reviewPeriodDays,
              z: analysis.serviceLevelZ,
              sigmaDemand: analysis.sigmaDailyDemand,
            },
            baseline: { triggerCoverDays: 7, orderCoverDays: 14 },
          });
          return {
            sku: report.sku,
            days: report.days,
            engineFillRate: report.engine.fillRate,
            baselineFillRate: report.baseline.fillRate,
            engineStockoutDays: report.engine.stockoutDays,
            baselineStockoutDays: report.baseline.stockoutDays,
            engineInventoryValue: report.engine.averageInventoryValue,
            baselineInventoryValue: report.baseline.averageInventoryValue,
            capitalFreed: report.capitalFreed,
            revenueProtected: report.revenueProtected,
          };
        },
      ),
      // ---- Draft ---------------------------------------------------------
      define(
        'draft_purchase_orders',
        'D',
        'Group suggested quantities by supplier into draft POs, draft supplier emails and create one approval request.',
        z.object({
          ownerName: z.string().optional(),
          company: z.string().optional(),
          budget: z.number().min(0).optional(),
        }),
        z.object({
          approvalId: z.string().nullable(),
          poNumbers: z.array(z.string()),
          poCount: z.number(),
          supplierCount: z.number(),
          units: z.number(),
          totalValue: z.number(),
          emailCount: z.number(),
          plans: z.array(
            z.object({
              poNumber: z.string(),
              supplierName: z.string(),
              lines: z.number(),
              totalValue: z.number(),
              expectedDelivery: z.string(),
            }),
          ),
        }),
        async (args) => this.draftPurchaseOrders(args),
      ),
      define(
        'draft_supplier_email',
        'D',
        'Draft an order, chase or reply email to one supplier.',
        z.object({
          supplierId: z.string(),
          intent: z.enum(['ORDER', 'CHASE', 'REPLY']),
          poNumber: z.string().optional(),
          note: z.string().optional(),
        }),
        z.object({
          supplierName: z.string(),
          poNumber: z.string().nullable(),
          subject: z.string(),
          body: z.string(),
          intent: z.string(),
        }),
        async (args) => {
          const supplier = await this.prisma.supplier.findUnique({ where: { id: args.supplierId } });
          if (!supplier) throw new Error(`No supplier with id ${args.supplierId}`);
          const po = args.poNumber
            ? await this.prisma.purchaseOrder.findFirst({
                where: { poNumber: args.poNumber },
                include: { lines: true },
              })
            : await this.prisma.purchaseOrder.findFirst({
                where: { supplierId: supplier.id, status: { in: ['DRAFT', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } },
                orderBy: { createdAt: 'desc' },
                include: { lines: true },
              });
          const today = todayKey();
          const orders: SupplierEmailInput[] = [
            {
              poNumber: po?.poNumber ?? `PO-${today}`,
              supplierName: supplier.name,
              supplierEmail: supplier.email,
              expectedDelivery: po?.expectedDelivery.toISOString().slice(0, 10) ?? addDays(today, 7),
              totalValue: po?.totalValue ?? 0,
              notes: args.note,
              lines: (po?.lines ?? []).map((line) => ({
                sku: line.sku,
                name: line.name,
                quantity: line.quantity,
                unit: 'unit',
                unitCost: line.unitCost,
                lineTotal: line.lineTotal,
              })),
            },
          ];
          const drafts =
            args.intent === 'CHASE' && po
              ? await this.ai.draftFollowUpEmails({
                  ownerName: 'the owner',
                  company: 'Northwind Mart',
                  today,
                  orders: orders.map((order) => ({
                    ...order,
                    daysLate: Math.max(1, diffDays(order.expectedDelivery, today)),
                  })),
                })
              : await this.ai.draftSupplierEmails({
                  ownerName: 'the owner',
                  company: 'Northwind Mart',
                  today,
                  orders,
                });
          return {
            supplierName: supplier.name,
            poNumber: po?.poNumber ?? null,
            subject: drafts[0]?.subject ?? `Order from Northwind Mart`,
            body: drafts[0]?.body ?? '',
            intent: args.intent,
          };
        },
      ),
      define(
        'draft_counter_offer',
        'D',
        'Counter a supplier price inside the owner\'s maximum increase.',
        z.object({
          sku: z.string(),
          lastAcceptedPrice: z.number().min(0),
          requestedPrice: z.number().min(0),
          maxIncreasePct: z.number().min(0).max(100).optional(),
        }),
        z.object({
          sku: z.string(),
          lastAcceptedPrice: z.number(),
          requestedPrice: z.number(),
          counterPrice: z.number(),
          accepted: z.boolean(),
          reason: z.string(),
        }),
        async (args) => {
          const limit = args.lastAcceptedPrice * (1 + (args.maxIncreasePct ?? 2) / 100);
          const counter = round2(Math.min(args.requestedPrice, limit));
          return {
            sku: args.sku,
            lastAcceptedPrice: round2(args.lastAcceptedPrice),
            requestedPrice: round2(args.requestedPrice),
            counterPrice: counter,
            accepted: counter >= args.requestedPrice,
            reason:
              counter >= args.requestedPrice
                ? 'the requested price is inside the owner limit'
                : `the counter is capped ${args.maxIncreasePct ?? 2}% above the last accepted price`,
          };
        },
      ),
      define(
        'record_classification',
        'D',
        'Store a reply intent, extracted fields and confidence.',
        z.object({
          messageId: z.string(),
          intent: z.enum([
            'CONFIRMATION',
            'PARTIAL',
            'DELAY',
            'PRICE_CHANGE',
            'OUT_OF_STOCK',
            'SUBSTITUTE',
            'QUESTION',
            'OTHER',
          ]),
          confidence: z.number().min(0).max(1),
          fields: z.unknown().optional(),
        }),
        z.object({
          messageId: z.string(),
          intent: z.string(),
          confidence: z.number(),
          accepted: z.boolean(),
          note: z.string(),
        }),
        async (args) => {
          const accepted = args.confidence >= 0.7;
          return {
            messageId: args.messageId,
            intent: args.intent,
            confidence: args.confidence,
            accepted,
            note: accepted
              ? 'classification accepted; the caller may apply the typed fields'
              : 'confidence below 0.70, so nothing changed and the message needs the owner',
          };
        },
      ),
      define(
        'apply_eta_update',
        'D',
        'Update a purchase order expected date from a classified reply.',
        z.object({ poNumber: z.string(), expectedDelivery: z.string() }),
        z.object({ poNumber: z.string(), previousDelivery: z.string(), expectedDelivery: z.string() }),
        async (args) => {
          const po = await this.prisma.purchaseOrder.findFirst({
            where: { poNumber: args.poNumber },
          });
          if (!po) throw new Error(`No purchase order ${args.poNumber}`);
          const previous = po.expectedDelivery.toISOString().slice(0, 10);
          await this.prisma.purchaseOrder.update({
            where: { id: po.id },
            data: { expectedDelivery: new Date(`${args.expectedDelivery}T00:00:00.000Z`) },
          });
          return { poNumber: po.poNumber, previousDelivery: previous, expectedDelivery: args.expectedDelivery };
        },
      ),
      define(
        'open_exception',
        'D',
        'Queue a mismatch or low-confidence item for the owner.',
        z.object({
          type: z.enum([
            'SHORT',
            'OVER',
            'WRONG_ITEM',
            'PRICE_VARIANCE',
            'MISSING_LINE',
            'TOTAL_MISMATCH',
            'DUPLICATE_INVOICE',
          ]),
          sku: z.string().optional(),
          evidence: z.string(),
        }),
        z.object({ id: z.string(), type: z.string(), sku: z.string().nullable(), status: z.string(), evidence: z.string() }),
        async (args, context) => ({
          id: `EXC-${args.type}-${args.sku ?? 'GENERAL'}-${context.now().toISOString().slice(0, 10)}`,
          type: args.type,
          sku: args.sku ?? null,
          status: 'OPEN',
          evidence: args.evidence,
        }),
      ),
      define(
        'propose_preference',
        'D',
        'Suggest a stored preference, pending owner confirmation.',
        z.object({
          key: z.string(),
          value: z.number(),
          provenance: z.string(),
        }),
        z.object({ key: z.string(), value: z.number(), status: z.string(), provenance: z.string() }),
        async (args) => ({ ...args, status: 'PENDING' }),
      ),

      // ---- External ------------------------------------------------------
      define(
        'send_email',
        'X',
        'Send an approved draft through the configured mail provider.',
        z.object({ to: z.string(), subject: z.string(), body: z.string() }),
        z.object({ sent: z.boolean(), provider: z.string(), messageId: z.string() }),
        async (args, context) => {
          const result = await this.integrations.getMail().send({
            to: args.to,
            subject: args.subject,
            body: args.body,
          });
          void context;
          return { sent: true, provider: result.provider, messageId: result.messageId };
        },
      ),
      define(
        'create_calendar_event',
        'X',
        'Create an approved follow-up reminder.',
        z.object({ title: z.string(), date: z.string(), description: z.string().optional() }),
        z.object({ eventId: z.string(), title: z.string(), date: z.string() }),
        async (args) => {
          const event = await this.integrations.getCalendar().createReminder({
            title: args.title,
            description: args.description ?? args.title,
            date: args.date,
          });
          return { eventId: event.eventId, title: args.title, date: args.date };
        },
      ),
      define(
        'send_telegram',
        'X',
        'Notify the owner or request an approval on Telegram.',
        z.object({ text: z.string() }),
        z.object({ delivered: z.boolean(), mode: z.string(), reason: z.string() }),
        async (args) => {
          const result = await this.telegram.sendMessage(args.text, 'TOOL');
          return {
            delivered: result.delivered,
            mode: result.mode,
            reason:
              result.reason ??
              (result.delivered ? 'Delivered to the owner on Telegram.' : 'Recorded in demo mode.'),
          };
        },
      ),
      define(
        'confirm_receipt',
        'X',
        'Confirm a goods receipt: raise stock, lower on-order and record the delivery.',
        z.object({ poId: z.string() }),
        z.object({ poNumber: z.string(), status: z.string(), lines: z.number() }),
        async (args) => {
          const order = await this.purchaseOrders.receive(args.poId);
          return { poNumber: order.poNumber, status: order.status, lines: order.lines.length };
        },
      ),
    ];
  }

  // -------------------------------------------------------------------------
  // The one draft tool that creates records for the approval queue
  // -------------------------------------------------------------------------

  private async draftPurchaseOrders(args: {
    ownerName?: string;
    company?: string;
    budget?: number;
  }): Promise<{
    approvalId: string | null;
    poNumbers: string[];
    poCount: number;
    supplierCount: number;
    units: number;
    totalValue: number;
    emailCount: number;
    plans: Array<{
      poNumber: string;
      supplierName: string;
      lines: number;
      totalValue: number;
      expectedDelivery: string;
    }>;
  }> {
    const today = todayKey();
    const owner = await this.prisma.user.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { name: true, company: true },
    });
    const ownerName = args.ownerName ?? owner?.name ?? 'the owner';
    const company = args.company ?? owner?.company ?? 'Northwind Mart';

    const portfolio = await this.analysis.getPortfolio(true);
    let plans: SupplierOrderPlan[] = planPurchaseOrders(portfolio.analyses, today);

    if (args.budget !== undefined) {
      const funded = new Set(
        optimiseBudget(
          budgetCandidates(portfolio.analyses, portfolio.policy.reviewPeriodDays),
          args.budget,
        ).decisions
          .filter((decision) => decision.option !== 'skip')
          .map((decision) => decision.sku),
      );

      // The optimiser chooses SKUs, but a PO line is charged at the supplier's
      // pack-rounded quantity, which can be larger than the option it funded.
      // Take lines risk-first until the cash runs out so the batch can never
      // exceed the owner's limit (AC-5).
      const riskRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
      const riskBySku = new Map(
        portfolio.analyses.map((analysis) => [analysis.sku, analysis.risk as string]),
      );
      const flat = plans.flatMap((plan) =>
        plan.lines
          .filter((line) => funded.has(line.sku))
          .map((line) => ({ plan, line, risk: riskRank[riskBySku.get(line.sku) ?? 'LOW'] ?? 3 })),
      );
      flat.sort(
        (a, b) =>
          a.risk - b.risk ||
          b.line.lineTotal - a.line.lineTotal ||
          a.line.sku.localeCompare(b.line.sku),
      );

      let remaining = round2(args.budget);
      const kept = new Map<string, typeof plans[number]['lines']>();
      for (const { plan, line } of flat) {
        if (line.lineTotal > remaining + 1e-6) continue;
        remaining = round2(remaining - line.lineTotal);
        const lines = kept.get(plan.supplier.id) ?? [];
        lines.push(line);
        kept.set(plan.supplier.id, lines);
      }

      plans = plans
        .map((plan) => ({
          ...plan,
          lines: kept.get(plan.supplier.id) ?? [],
        }))
        .filter((plan) => plan.lines.length > 0)
        .map((plan) => ({
          ...plan,
          totalValue: round2(plan.lines.reduce((total, line) => total + line.lineTotal, 0)),
        }));
    }

    // A pending draft batch from today is still waiting for the owner. Reuse it
    // when it matches today's plan exactly, so a second run cannot duplicate
    // it; supersede it when the portfolio has moved (SRS §9.2, FR-21).
    const openBatch = await this.prisma.approvalRequest.findFirst({
      where: {
        type: 'PURCHASE_ORDERS',
        status: 'PENDING',
        createdAt: { gte: new Date(`${today}T00:00:00.000Z`) },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        purchaseOrders: {
          include: { supplier: true, lines: true },
          orderBy: { poNumber: 'asc' },
        },
        emails: true,
      },
    });

    if (plans.length === 0) {
      if (openBatch) {
        await this.supersede(openBatch.id, 'the next analysis found no remaining need');
      }
      return {
        approvalId: null,
        poNumbers: [],
        poCount: 0,
        supplierCount: 0,
        units: 0,
        totalValue: 0,
        emailCount: 0,
        plans: [],
      };
    }

    const units = plans.reduce(
      (total, plan) => total + plan.lines.reduce((lineTotal, line) => lineTotal + line.quantity, 0),
      0,
    );
    const totalValue = round2(plans.reduce((total, plan) => total + plan.totalValue, 0));

    if (args.budget === undefined && openBatch && openBatch.purchaseOrders.length > 0) {
      const orders = openBatch.purchaseOrders;
      const allDraft = orders.every((order) => order.status === 'DRAFT');
      const batchUnits = orders.reduce(
        (total, order) =>
          total + order.lines.reduce((lineTotal, line) => lineTotal + line.quantity, 0),
        0,
      );
      const batchValue = round2(orders.reduce((total, order) => total + order.totalValue, 0));
      if (allDraft && batchUnits === units && Math.abs(batchValue - totalValue) < 0.01) {
        return {
          approvalId: openBatch.id,
          poNumbers: orders.map((order) => order.poNumber),
          poCount: orders.length,
          supplierCount: orders.length,
          units: batchUnits,
          totalValue: batchValue,
          emailCount: openBatch.emails.length,
          plans: orders.map((order) => ({
            poNumber: order.poNumber,
            supplierName: order.supplier.name,
            lines: order.lines.length,
            totalValue: order.totalValue,
            expectedDelivery: order.expectedDelivery.toISOString().slice(0, 10),
          })),
        };
      }
      if (allDraft) {
        await this.supersede(openBatch.id, 'a newer analysis replaced it');
      }
    }

    const approval = await this.prisma.approvalRequest.create({
      data: {
        type: 'PURCHASE_ORDERS',
        status: 'PENDING',
        title: `Replenishment batch · ${today}`,
        summary: `${plans.length} supplier order${plans.length === 1 ? '' : 's'} drafted from the reorder engine.`,
        rationale: `${units} units across ${plans.length} supplier${plans.length === 1 ? '' : 's'}. Nothing has been sent.`,
        payload: {},
      },
    });

    const poNumbers: string[] = [];
    const poIds: string[] = [];
    for (const plan of plans) {
      const poNumber = await nextPoNumber(this.prisma, today);
      poNumbers.push(poNumber);
      const po = await this.prisma.purchaseOrder.create({
        data: {
          poNumber,
          supplierId: plan.supplier.id,
          status: 'DRAFT',
          totalValue: plan.totalValue,
          expectedDelivery: new Date(`${plan.expectedDelivery}T00:00:00.000Z`),
          notes: plan.belowMinOrderValue
            ? `Below the supplier minimum order value of ${plan.supplier.minOrderValue}.`
            : null,
          approvalId: approval.id,
          lines: {
            create: plan.lines.map((line) => ({
              productId: line.productId,
              sku: line.sku,
              name: line.name,
              quantity: line.quantity,
              unitCost: line.unitCost,
              lineTotal: line.lineTotal,
            })),
          },
        },
      });
      poIds.push(po.id);
    }

    let emailCount = 0;
    try {
      const inputs: SupplierEmailInput[] = plans.map((plan, index) => ({
        poNumber: poNumbers[index],
        supplierName: plan.supplier.name,
        supplierEmail: plan.supplier.email,
        expectedDelivery: plan.expectedDelivery,
        totalValue: plan.totalValue,
        notes: plan.belowMinOrderValue
          ? `Note: this order is below your usual minimum of ${plan.supplier.minOrderValue}; we would still like to place it.`
          : undefined,
        lines: plan.lines.map((line) => ({
          sku: line.sku,
          name: line.name,
          quantity: line.quantity,
          unit: line.unit,
          unitCost: line.unitCost,
          lineTotal: line.lineTotal,
        })),
      }));
      const emails = await this.ai.draftSupplierEmails({
        ownerName,
        company,
        today,
        orders: inputs,
      });
      const provider = this.integrations.getMail().mode === 'real' ? 'gmail' : 'demo';
      emailCount = emails.length;
      for (let index = 0; index < emails.length; index++) {
        const email = emails[index];
        await this.prisma.supplierEmail.create({
          data: {
            supplierId: plans[index].supplier.id,
            purchaseOrderId: poIds[index],
            approvalId: approval.id,
            toEmail: plans[index].supplier.email,
            subject: email.subject,
            body: email.body,
            status: 'DRAFT',
            provider,
          },
        });
      }
    } catch {
      // A drafting failure must not lose the POs or the approval; the owner
      // can still review the orders and the emails can be redrafted.
      emailCount = 0;
    }

    await this.prisma.approvalRequest.update({
      where: { id: approval.id },
      data: {
        payload: {
          poIds,
          poNumbers,
          emailCount,
          supplierCount: plans.length,
          totalValue,
          units,
        },
      },
    });

    return {
      approvalId: approval.id,
      poNumbers,
      poCount: poNumbers.length,
      supplierCount: plans.length,
      units,
      totalValue,
      emailCount,
      plans: plans.map((plan, index) => ({
        poNumber: poNumbers[index],
        supplierName: plan.supplier.name,
        lines: plan.lines.length,
        totalValue: plan.totalValue,
        expectedDelivery: plan.expectedDelivery,
      })),
    };
  }

  /**
   * Retire a pending batch that the latest analysis no longer supports. Only
   * untouched DRAFT records are cancelled; anything already approved or sent is
   * left alone and the owner still sees it.
   */
  private async supersede(approvalId: string, reason: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.updateMany({
        where: { approvalId, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
      await tx.supplierEmail.updateMany({
        where: { approvalId, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
      await tx.approvalRequest.update({
        where: { id: approvalId },
        data: {
          status: 'SUPERSEDED',
          decidedAt: new Date(),
          decidedBy: 'engine',
          decisionNote: `Superseded: ${reason}.`,
        },
      });
    });
  }
}

// ---------------------------------------------------------------------------
// Local helpers
// ---------------------------------------------------------------------------

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
}

function stddev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)));
}

function parseTiers(value: unknown): Array<{ quantity: number; unitPrice: number }> {
  if (!Array.isArray(value)) return [];
  return value
    .map((tier) => tier as { minQty?: number; quantity?: number; unitCost?: number; unitPrice?: number })
    .map((tier) => ({
      quantity: Number(tier.quantity ?? tier.minQty ?? 0),
      unitPrice: Number(tier.unitPrice ?? tier.unitCost ?? 0),
    }))
    .filter((tier) => tier.quantity > 0 && tier.unitPrice > 0);
}

