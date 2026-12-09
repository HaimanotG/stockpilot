import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  addDays,
  detectSupplierDelays,
  planPurchaseOrders,
  type ProductAnalysis,
  type PurchaseOrderRef,
  type SupplierOrderPlan,
} from '@stockpilot/core';
import { AiService, type DailyReportInput, type SupplierEmailInput } from '../ai/ai.service';
import { AnalysisService } from '../analysis/analysis.service';
import { todayKey } from '../common/dates';
import { nextPoNumber } from '../common/po-number';
import { appConfig } from '../config/app-config';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';

type Trigger = 'MANUAL' | 'SCHEDULED' | 'COMMAND' | 'SYSTEM';

class RunRecorder {
  private seq = 0;

  constructor(
    private readonly prisma: PrismaService,
    readonly runId: string,
  ) {}

  async step(
    phase: string,
    title: string,
    detail?: string,
    level: 'info' | 'success' | 'warn' | 'error' = 'info',
    payload?: unknown,
  ) {
    this.seq += 1;
    return this.prisma.agentEvent.create({
      data: {
        runId: this.runId,
        seq: this.seq,
        phase,
        title,
        detail,
        level,
        payload: payload === undefined ? undefined : (payload as object),
      },
    });
  }

  async finish(
    status: 'COMPLETED' | 'FAILED' | 'WAITING_APPROVAL',
    data: { summary?: string; headline?: string; stats?: unknown; error?: string } = {},
  ) {
    return this.prisma.agentRun.update({
      where: { id: this.runId },
      data: {
        status,
        summary: data.summary,
        headline: data.headline,
        stats: data.stats === undefined ? undefined : (data.stats as object),
        error: data.error,
        finishedAt: new Date(),
      },
    });
  }
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
    private readonly ai: AiService,
    private readonly integrations: IntegrationsService,
  ) {}

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  async listRuns(query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 15));
    const where = query.type ? { type: query.type } : {};
    const [total, runs] = await Promise.all([
      this.prisma.agentRun.count({ where }),
      this.prisma.agentRun.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { events: true, purchaseOrders: true, approvals: true } },
        },
      }),
    ]);
    return { items: runs, total, page, pageSize };
  }

  async getRun(id: string) {
    const run = await this.prisma.agentRun.findUnique({
      where: { id },
      include: {
        events: { orderBy: { seq: 'asc' } },
        purchaseOrders: {
          select: {
            id: true,
            poNumber: true,
            status: true,
            totalValue: true,
            expectedDelivery: true,
            supplier: { select: { id: true, name: true } },
            _count: { select: { lines: true } },
          },
        },
        approvals: {
          select: {
            id: true,
            type: true,
            status: true,
            title: true,
            summary: true,
            createdAt: true,
            decidedAt: true,
          },
        },
      },
    });
    if (!run) throw new NotFoundException('Agent run not found');
    const report = await this.prisma.report.findFirst({ where: { runId: id }, orderBy: { createdAt: 'desc' } });
    return { ...run, report };
  }

  async activity(limit = 20) {
    const events = await this.prisma.agentEvent.findMany({
      take: Math.min(100, Math.max(1, limit)),
      orderBy: { createdAt: 'desc' },
      include: { run: { select: { id: true, type: true, status: true, trigger: true } } },
    });
    return { items: events };
  }

  async getStatus() {
    const [lastRun, pendingApprovals, openPurchaseOrders, skuCount] = await Promise.all([
      this.prisma.agentRun.findFirst({ orderBy: { startedAt: 'desc' } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.purchaseOrder.count({
        where: { status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } },
      }),
      this.prisma.product.count({ where: { isActive: true } }),
    ]);

    return {
      ai: this.ai.status,
      integrations: this.integrations.modes,
      scheduler: {
        enabled: appConfig.scheduler.enabled,
        cron: appConfig.scheduler.cron,
        timezone: appConfig.scheduler.timezone,
        endpoint: '/api/scheduler/daily-analysis',
      },
      lastRun,
      pendingApprovals,
      openPurchaseOrders,
      skuCount,
    };
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  async handleCommand(text: string, user: { name: string; company: string }) {
    const trimmed = text.trim();
    if (!trimmed) throw new BadRequestException('Command text is required');

    const portfolio = await this.analysis.getPortfolio();
    const [pendingApprovals, openPurchaseOrders] = await Promise.all([
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.purchaseOrder.count({ where: { status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } } }),
    ]);

    const intent = await this.ai.parseCommand(trimmed, {
      today: todayKey(),
      skuHints: portfolio.analyses.slice(0, 60).map((a) => a.sku),
      pendingApprovals,
      openPurchaseOrders,
    });

    let result: unknown;
    switch (intent.intent) {
      case 'FOLLOW_UP_DELAYS':
        result = await this.executeFollowUps('COMMAND', trimmed, user);
        break;
      case 'PRODUCT_QUESTION':
        result = await this.executeProductQuestion(intent.sku ?? null, trimmed, user);
        break;
      case 'DAILY_REPORT':
        result = await this.executeReportOnly(trimmed, user);
        break;
      case 'RUN_ANALYSIS':
      default:
        result = await this.executeAnalysis('COMMAND', trimmed, user);
        break;
    }

    return { intent, run: result };
  }

  // -------------------------------------------------------------------------
  // Run: full replenishment analysis
  // -------------------------------------------------------------------------

  async executeAnalysis(trigger: Trigger, commandText?: string, user?: { name: string; company: string }) {
    const today = todayKey();
    const run = await this.prisma.agentRun.create({
      data: {
        type: trigger === 'COMMAND' ? 'COMMAND' : 'DAILY_ANALYSIS',
        trigger,
        commandText,
        status: 'RUNNING',
      },
    });
    const rec = new RunRecorder(this.prisma, run.id);
    const ownerName = user?.name ?? 'the owner';
    const company = user?.company ?? 'Northwind Mart';

    try {
      // 1. Ingest ------------------------------------------------------------
      const sheetsMode = this.integrations.getSheets().mode;
      let inventoryRows = 0;
      let salesRows = 0;
      if (sheetsMode === 'real') {
        const sync = await this.integrations.syncSheets();
        inventoryRows = sync.productsUpserted;
        salesRows = sync.salesUpserted;
        await rec.step(
          'ingest',
          'Synced inventory from Google Sheets',
          `${inventoryRows} products and ${salesRows} sales rows refreshed.`,
          'success',
        );
      } else {
        [inventoryRows, salesRows] = await Promise.all([
          this.prisma.product.count({ where: { isActive: true } }),
          this.prisma.salesRecord.count(),
        ]);
        await rec.step(
          'ingest',
          'Loaded the seeded spreadsheet mirror',
          `${inventoryRows} SKUs and ${salesRows.toLocaleString('en-US')} sales rows (demo adapter).`,
          'info',
        );
      }

      // 2. Analyse ----------------------------------------------------------
      const portfolio = await this.analysis.getPortfolio(true);
      const { analyses, summary, snapshots } = portfolio;
      await rec.step(
        'analyse',
        `Scored ${summary.skuCount} SKUs`,
        `${summary.criticalCount} critical · ${summary.highCount} high · ${summary.mediumCount} medium · ${summary.fastMoverCount} fast movers · ${summary.deadStockCount} dead stock.`,
        summary.criticalCount > 0 ? 'warn' : 'success',
        {
          critical: summary.criticalCount,
          high: summary.highCount,
          medium: summary.mediumCount,
          revenueAtRisk: summary.projectedRevenueAtRisk,
        },
      );

      // 3. Deterministic recommendations + supplier grouping ----------------
      const plans = planPurchaseOrders(analyses, today);
      const units = plans.reduce((total, plan) => total + plan.lines.reduce((t, line) => t + line.quantity, 0), 0);
      await rec.step(
        'recommend',
        `${plans.length} purchase order${plans.length === 1 ? '' : 's'} drafted`,
        `${units} units · ${money(summary.capitalRequired)} across ${plans.length} supplier${plans.length === 1 ? '' : 's'}. Every quantity came from the reorder engine.`,
        plans.length ? 'success' : 'info',
        plans.map((plan) => ({
          supplier: plan.supplier.name,
          lines: plan.lines.length,
          totalValue: plan.totalValue,
          expectedDelivery: plan.expectedDelivery,
          belowMinOrderValue: plan.belowMinOrderValue,
        })),
      );

      // 4. Supplier delivery exceptions -------------------------------------
      const delayed = await this.getDelayedOrders(today);
      if (delayed.length > 0) {
        await rec.step(
          'suppliers',
          `${delayed.length} late supplier order${delayed.length === 1 ? '' : 's'} detected`,
          delayed.map((d) => `${d.purchaseOrder.poNumber} · ${d.purchaseOrder.supplierName} · ${d.daysLate}d late`).join(' · '),
          'warn',
        );
      } else {
        await rec.step('suppliers', 'No late supplier orders', 'All open orders are inside their promised window.', 'success');
      }

      const fastMovers = this.buildFastMovers(analyses, snapshots, today);

      // 5. Gemini narrative --------------------------------------------------
      const focus = analyses.filter((a) => a.suggestedQty > 0).slice(0, 10);
      const explanation = await this.ai.explainPortfolio({
        summary,
        policy: portfolio.policy,
        today,
        company,
        ownerName,
        focus,
        plans,
        delayedOrders: delayed.map((d) => ({
          poNumber: d.purchaseOrder.poNumber,
          supplierName: d.purchaseOrder.supplierName,
          daysLate: d.daysLate,
          expectedDelivery: d.purchaseOrder.expectedDelivery,
        })),
        fastMovers,
      });
      await rec.step(
        'reason',
        explanation.headline,
        `${explanation.narrative} (${this.ai.mode === 'gemini' ? 'Gemini' : 'template'} mode)`,
        'info',
        { risks: explanation.risks, actions: explanation.actions },
      );

      // 6. Draft POs + emails + approval ------------------------------------
      let approvalId: string | null = null;
      let emailCount = 0;
      let poNumbers: string[] = [];

      if (plans.length > 0) {
        const approval = await this.prisma.approvalRequest.create({
          data: {
            type: 'PURCHASE_ORDERS',
            status: 'PENDING',
            title: `Replenishment batch · ${today}`,
            summary: explanation.headline,
            rationale: explanation.narrative,
            runId: run.id,
            payload: {},
          },
        });
        approvalId = approval.id;

        const poIds: string[] = [];
        poNumbers = [];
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
                ? `Below the supplier minimum order value of ${money(plan.supplier.minOrderValue)}.`
                : null,
              agentRunId: run.id,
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

        const emailInputs: SupplierEmailInput[] = plans.map((plan, index) => ({
          poNumber: poNumbers[index],
          supplierName: plan.supplier.name,
          supplierEmail: plan.supplier.email,
          expectedDelivery: plan.expectedDelivery,
          totalValue: plan.totalValue,
          notes: plan.belowMinOrderValue
            ? `Note: this order is below your usual minimum of ${money(plan.supplier.minOrderValue)}; we would still like to place it.`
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
          orders: emailInputs,
        });
        emailCount = emails.length;

        for (let index = 0; index < emails.length; index++) {
          const email = emails[index];
          const plan = plans[index];
          const poId = poIds[index];
          await this.prisma.supplierEmail.create({
            data: {
              supplierId: plan.supplier.id,
              purchaseOrderId: poId,
              approvalId: approval.id,
              toEmail: plan.supplier.email,
              subject: email.subject,
              body: email.body,
              status: 'DRAFT',
              provider: this.integrations.getMail().mode === 'real' ? 'gmail' : 'demo',
            },
          });
        }

        await this.prisma.approvalRequest.update({
          where: { id: approval.id },
          data: {
            payload: {
              poIds,
              poNumbers,
              emailCount,
              supplierCount: plans.length,
              totalValue: summary.capitalRequired,
              units,
              risks: explanation.risks,
              actions: explanation.actions,
              focusOrder: explanation.focusOrder,
            },
          },
        });

        await rec.step(
          'approval',
          'Approval request created',
          `${poNumbers.join(', ')} · ${emailCount} supplier email${emailCount === 1 ? '' : 's'} drafted. Nothing has been sent.`,
          'success',
          { approvalId: approval.id, poNumbers },
        );
      }

      // 7. Daily report ------------------------------------------------------
      const reportInput: DailyReportInput = {
        company,
        ownerName,
        today,
        summary,
        focus: focus.map((a) => ({
          sku: a.sku,
          name: a.name,
          risk: a.risk,
          daysOfCover: a.daysOfCover,
          suggestedQty: a.suggestedQty,
          orderValue: a.orderValue,
          projectedStockoutDate: a.projectedStockoutDate,
        })),
        plans: plans.map((plan, index) => ({
          supplierName: plan.supplier.name,
          poNumber: poNumbers[index] ?? `PO-${today}`,
          totalValue: plan.totalValue,
          lines: plan.lines.length,
          expectedDelivery: plan.expectedDelivery,
        })),
        delayedOrders: delayed.map((d) => ({
          poNumber: d.purchaseOrder.poNumber,
          supplierName: d.purchaseOrder.supplierName,
          daysLate: d.daysLate,
        })),
      };
      const report = await this.ai.dailyReport(reportInput);
      const savedReport = await this.prisma.report.create({
        data: {
          date: new Date(`${today}T00:00:00.000Z`),
          type: 'DAILY',
          title: report.title,
          markdown: report.markdown,
          metrics: summary as unknown as object,
          runId: run.id,
        },
      });
      await rec.step('report', 'Daily report ready', report.title, 'success', { reportId: savedReport.id });

      // 8. Finish ------------------------------------------------------------
      const status = plans.length > 0 ? 'WAITING_APPROVAL' : 'COMPLETED';
      await rec.finish(status, {
        headline: explanation.headline,
        summary: explanation.narrative,
        stats: {
          skuCount: summary.skuCount,
          critical: summary.criticalCount,
          high: summary.highCount,
          medium: summary.mediumCount,
          plans: plans.length,
          units,
          capitalRequired: summary.capitalRequired,
          emails: emailCount,
          delayedOrders: delayed.length,
          reportId: savedReport.id,
          approvalId,
        },
      });

      return this.getRun(run.id);
    } catch (error) {
      this.logger.error(`Analysis run ${run.id} failed`, error as Error);
      await rec.step('error', 'Run failed', (error as Error).message, 'error');
      await rec.finish('FAILED', { error: (error as Error).message });
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Run: supplier follow-ups
  // -------------------------------------------------------------------------

  async executeFollowUps(trigger: Trigger, commandText?: string, user?: { name: string; company: string }) {
    const today = todayKey();
    const run = await this.prisma.agentRun.create({
      data: { type: 'SUPPLIER_FOLLOWUP', trigger, commandText, status: 'RUNNING' },
    });
    const rec = new RunRecorder(this.prisma, run.id);

    try {
      const delayed = await this.getDelayedOrders(today);
      await rec.step(
        'suppliers',
        `${delayed.length} late purchase order${delayed.length === 1 ? '' : 's'}`,
        delayed.length
          ? delayed.map((d) => `${d.purchaseOrder.poNumber} (${d.daysLate}d)`).join(', ')
          : 'Every open order is within its promised delivery window.',
        delayed.length ? 'warn' : 'success',
      );

      if (delayed.length === 0) {
        await rec.finish('COMPLETED', {
          headline: 'No late supplier orders.',
          summary: 'All open purchase orders are still inside their delivery window. Nothing to chase today.',
          stats: { delayedOrders: 0 },
        });
        return this.getRun(run.id);
      }

      const orders = await this.prisma.purchaseOrder.findMany({
        where: { id: { in: delayed.map((d) => d.purchaseOrder.id) } },
        include: { supplier: true, lines: true },
      });

      const emails = await this.ai.draftFollowUpEmails({
        ownerName: user?.name ?? 'the owner',
        company: user?.company ?? 'Northwind Mart',
        today,
        orders: orders.map((order) => {
          const exception = delayed.find((d) => d.purchaseOrder.id === order.id)!;
          return {
            poNumber: order.poNumber,
            supplierName: order.supplier.name,
            supplierEmail: order.supplier.email,
            expectedDelivery: order.expectedDelivery.toISOString().slice(0, 10),
            daysLate: exception.daysLate,
            totalValue: order.totalValue,
            lines: order.lines.map((line) => ({
              sku: line.sku,
              name: line.name,
              quantity: line.quantity,
              unit: 'unit',
            })),
          };
        }),
      });
      await rec.step(
        'draft',
        `${emails.length} follow-up email${emails.length === 1 ? '' : 's'} drafted`,
        'Held for approval — no email leaves the system until you approve.',
        'success',
      );

      const approval = await this.prisma.approvalRequest.create({
        data: {
          type: 'SUPPLIER_FOLLOWUP',
          status: 'PENDING',
          title: `Supplier follow-ups · ${today}`,
          summary: `${delayed.length} late order${delayed.length === 1 ? '' : 's'} need a confirmed dispatch date.`,
          rationale: delayed
            .map((d) => `${d.purchaseOrder.poNumber} from ${d.purchaseOrder.supplierName} is ${d.daysLate} day(s) late.`)
            .join(' '),
          runId: run.id,
          payload: {
            poIds: delayed.map((d) => d.purchaseOrder.id),
            poNumbers: delayed.map((d) => d.purchaseOrder.poNumber),
            emailCount: emails.length,
            totalValue: delayed.reduce((total, d) => total + d.purchaseOrder.totalValue, 0),
            daysLate: delayed.map((d) => ({ poNumber: d.purchaseOrder.poNumber, daysLate: d.daysLate })),
          },
        },
      });

      for (let index = 0; index < emails.length; index++) {
        const order = orders[index];
        const email = emails[index];
        await this.prisma.supplierEmail.create({
          data: {
            supplierId: order.supplierId,
            purchaseOrderId: order.id,
            approvalId: approval.id,
            toEmail: order.supplier.email,
            subject: email.subject,
            body: email.body,
            status: 'DRAFT',
            provider: this.integrations.getMail().mode === 'real' ? 'gmail' : 'demo',
          },
        });
      }

      await rec.step('approval', 'Approval request created', `${emails.length} emails awaiting your approval.`, 'success', {
        approvalId: approval.id,
      });

      await rec.finish('WAITING_APPROVAL', {
        headline: `${delayed.length} late supplier order${delayed.length === 1 ? '' : 's'} need chasing.`,
        summary: `Drafted ${emails.length} follow-up emails covering ${delayed.length} overdue purchase orders.`,
        stats: { delayedOrders: delayed.length, emails: emails.length, approvalId: approval.id },
      });

      return this.getRun(run.id);
    } catch (error) {
      this.logger.error(`Follow-up run ${run.id} failed`, error as Error);
      await rec.step('error', 'Run failed', (error as Error).message, 'error');
      await rec.finish('FAILED', { error: (error as Error).message });
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Run: single-product question
  // -------------------------------------------------------------------------

  async executeProductQuestion(sku: string | null, commandText: string, user?: { name: string; company: string }) {
    const run = await this.prisma.agentRun.create({
      data: { type: 'PRODUCT_QUERY', trigger: 'COMMAND', commandText, status: 'RUNNING' },
    });
    const rec = new RunRecorder(this.prisma, run.id);

    try {
      const portfolio = await this.analysis.getPortfolio();
      const target = sku
        ? portfolio.analyses.find((a) => a.sku.toLowerCase() === sku.toLowerCase())
        : portfolio.analyses.find((a) => a.risk === 'CRITICAL') ?? portfolio.analyses[0];

      if (!target) throw new NotFoundException(sku ? `No product with SKU ${sku}` : 'No products found');

      await rec.step(
        'lookup',
        `Loaded ${target.sku} · ${target.name}`,
        `${target.risk} risk · ${target.daysOfCover} days of cover · ${money(target.orderValue)} suggested order.`,
        target.risk === 'CRITICAL' ? 'warn' : 'info',
      );

      const explanation = await this.ai.explainProduct(target);
      await rec.step('reason', `${target.sku} explained`, explanation.explanation, 'info', {
        actions: explanation.actions,
      });

      await rec.finish('COMPLETED', {
        headline: `${target.sku}: ${target.risk.toLowerCase()} risk, ${target.daysOfCover} days of cover.`,
        summary: explanation.explanation,
        stats: { productId: target.productId, sku: target.sku, risk: target.risk, suggestedQty: target.suggestedQty },
      });

      return this.getRun(run.id);
    } catch (error) {
      await rec.step('error', 'Run failed', (error as Error).message, 'error');
      await rec.finish('FAILED', { error: (error as Error).message });
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Run: report only
  // -------------------------------------------------------------------------

  async executeReportOnly(commandText: string, user?: { name: string; company: string }) {
    const run = await this.prisma.agentRun.create({
      data: { type: 'REPORT', trigger: 'COMMAND', commandText, status: 'RUNNING' },
    });
    const rec = new RunRecorder(this.prisma, run.id);

    try {
      const today = todayKey();
      const portfolio = await this.analysis.getPortfolio();
      const { summary, analyses } = portfolio;
      const focus = analyses.filter((a) => a.risk !== 'LOW').slice(0, 8);

      await rec.step('analyse', 'Portfolio snapshot ready', `${summary.criticalCount} critical · ${summary.highCount} high.`, 'info');

      const report = await this.ai.dailyReport({
        company: user?.company ?? 'Northwind Mart',
        ownerName: user?.name ?? 'the owner',
        today,
        summary,
        focus: focus.map((a) => ({
          sku: a.sku,
          name: a.name,
          risk: a.risk,
          daysOfCover: a.daysOfCover,
          suggestedQty: a.suggestedQty,
          orderValue: a.orderValue,
          projectedStockoutDate: a.projectedStockoutDate,
        })),
        plans: [],
        delayedOrders: (await this.getDelayedOrders(today)).map((d) => ({
          poNumber: d.purchaseOrder.poNumber,
          supplierName: d.purchaseOrder.supplierName,
          daysLate: d.daysLate,
        })),
      });

      const saved = await this.prisma.report.create({
        data: {
          date: new Date(`${today}T00:00:00.000Z`),
          type: 'DAILY',
          title: report.title,
          markdown: report.markdown,
          metrics: summary as unknown as object,
          runId: run.id,
        },
      });
      await rec.step('report', 'Report generated', report.title, 'success', { reportId: saved.id });

      await rec.finish('COMPLETED', {
        headline: report.title,
        summary: report.markdown.slice(0, 240),
        stats: { reportId: saved.id },
      });

      return this.getRun(run.id);
    } catch (error) {
      await rec.step('error', 'Run failed', (error as Error).message, 'error');
      await rec.finish('FAILED', { error: (error as Error).message });
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  async getDelayedOrders(today: string) {
    const openOrders = await this.prisma.purchaseOrder.findMany({
      where: {
        status: { in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] },
        expectedDelivery: { lt: new Date(`${today}T00:00:00.000Z`) },
      },
      include: { supplier: { select: { name: true, email: true } } },
      orderBy: { expectedDelivery: 'asc' },
    });

    const refs: PurchaseOrderRef[] = openOrders.map((order) => ({
      id: order.id,
      poNumber: order.poNumber,
      supplierName: order.supplier.name,
      supplierEmail: order.supplier.email,
      status: order.status,
      expectedDelivery: order.expectedDelivery.toISOString().slice(0, 10),
      totalValue: order.totalValue,
      createdAt: order.createdAt.toISOString(),
    }));

    return detectSupplierDelays(refs, today);
  }

  private buildFastMovers(
    analyses: ProductAnalysis[],
    snapshots: Array<{ id: string; sku: string; name: string; sales: Array<{ date: string; quantity: number; revenue?: number }> }>,
    today: string,
  ) {
    const last7 = new Set(Array.from({ length: 7 }, (_, i) => addDays(today, -i)));
    return snapshots
      .map((snapshot) => {
        let units7 = 0;
        let revenue7 = 0;
        for (const sale of snapshot.sales) {
          if (!last7.has(sale.date)) continue;
          units7 += sale.quantity;
          revenue7 += sale.revenue ?? 0;
        }
        const analysis = analyses.find((a) => a.productId === snapshot.id);
        return {
          sku: snapshot.sku,
          name: snapshot.name,
          units7: Math.round(units7),
          revenue7: Math.round(revenue7),
          trendPct: analysis?.trendPct ?? 0,
        };
      })
      .sort((a, b) => b.revenue7 - a.revenue7)
      .slice(0, 5);
  }
}

function money(value: number): string {
  return `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;
}
