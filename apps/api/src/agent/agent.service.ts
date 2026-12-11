import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type MessageEvent,
} from '@nestjs/common';
import {
  CopilotPlanner,
  createPolicy,
  runAgent,
  type AgentStep,
  type Planner,
} from '@stockpilot/agent';
import {
  addDays,
  detectSupplierDelays,
  type ProductAnalysis,
  type PurchaseOrderRef,
} from '@stockpilot/core';
import { Observable } from 'rxjs';
import { AiService, type DailyReportInput, type SupplierEmailInput } from '../ai/ai.service';
import { AnalysisService } from '../analysis/analysis.service';
import { todayKey } from '../common/dates';
import { appConfig, useGeminiPlanner } from '../config/app-config';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';
import { AgentToolsService } from '../tools/agent-tools.service';
import { AnalysisPlanner } from './analysis-planner';
import { GeminiPlanner } from './gemini-planner';

type Trigger = 'MANUAL' | 'SCHEDULED' | 'COMMAND' | 'SYSTEM';

/** Last successful observation of a tool in the run history. */
function lastResult(steps: AgentStep[], tool: string): unknown {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (step.phase === 'act' && step.tool === tool && step.result !== undefined) return step.result;
  }
  return undefined;
}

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
    private readonly tools: AgentToolsService,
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
  // Run: decision copilot (read-only, cited)
  // -------------------------------------------------------------------------

  async runCopilot(text: string) {
    const question = text.trim();
    if (question.length < 3) throw new BadRequestException('Question text is required');

    const suppliers = await this.prisma.supplier.findMany({ select: { name: true } });
    const run = await this.prisma.agentRun.create({
      data: {
        type: 'COPILOT',
        trigger: 'COMMAND',
        commandText: question,
        status: 'RUNNING',
      },
    });

    const deterministic = new CopilotPlanner({
      question,
      suppliers: suppliers.map((supplier) => supplier.name),
    });
    const planner: Planner = useGeminiPlanner()
      ? new GeminiPlanner({ mode: 'copilot', fallback: deterministic })
      : deterministic;

    try {
      const outcome = await runAgent({
        runId: run.id,
        goal: question,
        registry: this.tools.registry(),
        planner,
        policy: createPolicy(),
        level: 1,
        onStep: (step) => this.recordStep(run.id, step),
        fallback: ({ reason }) =>
          `I could not build a grounded answer this run (${reason}). Ask about a budget, a supplier delay, a SKU, a price break, an anomaly or open orders.`,
      });

      const citations = outcome.steps
        .filter((step) => step.phase === 'act' && step.status === 'ok' && step.tool)
        .map((step) => ({
          callId: `call-${step.sequence}`,
          tool: step.tool as string,
          args: step.args ?? {},
          resultHash: step.resultHash ?? null,
        }));

      await this.prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETED',
          finishedAt: new Date(),
          headline: outcome.text.split('. ')[0] ?? outcome.text,
          summary: outcome.text,
          stats: {
            intent: deterministic.intent,
            planner: planner instanceof GeminiPlanner ? planner.engine : 'deterministic',
            toolCalls: outcome.toolCalls,
            modelRequests: outcome.modelRequests,
            verified: outcome.verified,
            citations: citations.length,
          },
          plan: {
            planner:
              planner instanceof GeminiPlanner
                ? `${planner.engine}-copilot`
                : 'deterministic-copilot',
            intent: deterministic.intent,
            steps: outcome.steps.map((step) => ({
              sequence: step.sequence,
              phase: step.phase,
              tool: step.tool ?? null,
              status: step.status,
            })),
          },
        },
      });

      return {
        intent: deterministic.intent,
        answer: outcome.text,
        verified: outcome.verified,
        citations,
        run: await this.getRun(run.id),
      };
    } catch (error) {
      this.logger.error(`Copilot run ${run.id} failed`, error as Error);
      const last = await this.prisma.agentEvent.findFirst({
        where: { runId: run.id },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      });
      await this.prisma.agentEvent.create({
        data: {
          runId: run.id,
          seq: (last?.seq ?? 0) + 1,
          phase: 'error',
          level: 'error',
          title: 'Copilot run failed',
          detail: (error as Error).message,
        },
      });
      await this.prisma.agentRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', error: (error as Error).message, finishedAt: new Date() },
      });
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Run: full replenishment analysis
  // -------------------------------------------------------------------------

  async executeAnalysis(
    trigger: Trigger,
    commandText?: string,
    user?: { name: string; company: string },
    budget?: number,
  ) {
    const today = todayKey();
    const run = await this.prisma.agentRun.create({
      data: {
        type: trigger === 'COMMAND' ? 'COMMAND' : 'DAILY_ANALYSIS',
        trigger,
        commandText,
        status: 'RUNNING',
      },
    });

    const goal =
      budget === undefined
        ? `Daily replenishment review for ${today}`
        : `Daily replenishment review for ${today} with a cash budget of ${budget}`;

    const deterministic = new AnalysisPlanner({ budget });
    const planner: Planner = useGeminiPlanner()
      ? new GeminiPlanner({
          mode: 'analysis',
          fallback: deterministic,
          requiredTools: [
            'get_portfolio_summary',
            'draft_purchase_orders',
            'get_open_orders',
            'find_anomalies',
          ],
        })
      : deterministic;

    try {
      const outcome = await runAgent({
        runId: run.id,
        goal,
        registry: this.tools.registry(),
        planner,
        policy: createPolicy(),
        level: 2,
        onStep: (step) => this.recordStep(run.id, step),
        fallback: ({ reason }) =>
          `The run stopped before a verified brief (${reason}). The drafts from the completed steps are still available for review.`,
      });

      const plannerLabel =
        planner instanceof GeminiPlanner ? planner.engine : 'deterministic';

      const draft = lastResult(outcome.steps, 'draft_purchase_orders') as
        | {
            approvalId: string | null;
            poCount: number;
            supplierCount: number;
            units: number;
            totalValue: number;
          }
        | undefined;
      const summary = lastResult(outcome.steps, 'get_portfolio_summary') as
        | { critical: number; high: number; medium: number; capitalRequired: number }
        | undefined;
      const anomalies = lastResult(outcome.steps, 'find_anomalies') as
        | { flagCount: number }
        | undefined;

      const approvalId = draft?.approvalId ?? null;
      const status = approvalId ? 'WAITING_APPROVAL' : 'COMPLETED';

      await this.prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status,
          finishedAt: new Date(),
          headline: outcome.text.split('. ')[0] ?? outcome.text,
          summary: outcome.text,
          stats: {
            planner: plannerLabel,
            toolCalls: outcome.toolCalls,
            modelRequests: outcome.modelRequests,
            verified: outcome.verified,
            poCount: draft?.poCount ?? 0,
            supplierCount: draft?.supplierCount ?? 0,
            units: draft?.units ?? 0,
            totalValue: draft?.totalValue ?? 0,
            critical: summary?.critical ?? 0,
            high: summary?.high ?? 0,
            medium: summary?.medium ?? 0,
            capitalRequired: summary?.capitalRequired ?? 0,
            anomalies: anomalies?.flagCount ?? 0,
            approvalId,
          },
          plan: {
            planner: `${plannerLabel}-replenishment`,
            toolCalls: outcome.toolCalls,
            steps: outcome.steps.map((step) => ({
              sequence: step.sequence,
              phase: step.phase,
              tool: step.tool ?? null,
              status: step.status,
            })),
          },
        },
      });

      return this.getRun(run.id);
    } catch (error) {
      this.logger.error(`Analysis run ${run.id} failed`, error as Error);
      const last = await this.prisma.agentEvent.findFirst({
        where: { runId: run.id },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      });
      await this.prisma.agentEvent.create({
        data: {
          runId: run.id,
          seq: (last?.seq ?? 0) + 1,
          phase: 'error',
          level: 'error',
          title: 'Run failed',
          detail: (error as Error).message,
        },
      });
      await this.prisma.agentRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', error: (error as Error).message, finishedAt: new Date() },
      });
      throw error;
    }
  }

  /** Persist one runtime step as the AgentEvent row the console streams. */
  private async recordStep(runId: string, step: AgentStep): Promise<void> {
    await this.prisma.agentEvent.create({
      data: {
        runId,
        seq: step.sequence,
        phase: step.phase,
        level: step.status === 'ok' ? 'success' : step.status === 'error' ? 'error' : 'warn',
        title: step.tool ? `${step.phase} · ${step.tool}` : step.phase,
        detail: step.error ?? step.notes ?? null,
        payload: step.args === undefined ? undefined : ({ args: step.args } as object),
        tool: step.tool ?? null,
        args: step.args === undefined ? undefined : (step.args as object),
        resultHash: step.resultHash ?? null,
        latencyMs: step.latencyMs ?? null,
        tokens: step.tokens ?? null,
      },
    });
  }

  /** Server-sent events for one run, replaying from `after` and then tailing. */
  streamRun(runId: string, after = 0): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let cursor = after;
      let stopped = false;

      const tick = async () => {
        if (stopped) return;
        try {
          const events = await this.prisma.agentEvent.findMany({
            where: { runId, seq: { gt: cursor } },
            orderBy: { seq: 'asc' },
            take: 100,
          });
          for (const event of events) {
            cursor = event.seq;
            subscriber.next({ data: event });
          }
          const run = await this.prisma.agentRun.findUnique({
            where: { id: runId },
            select: { status: true },
          });
          if (!run) {
            subscriber.error(new NotFoundException('Run not found'));
            stopped = true;
            return;
          }
          if (run.status !== 'RUNNING' && events.length === 0) {
            subscriber.next({ type: 'done', data: { status: run.status } });
            subscriber.complete();
            stopped = true;
          }
        } catch (error) {
          subscriber.error(error);
          stopped = true;
        }
      };

      void tick();
      const timer = setInterval(() => void tick(), 1000);
      return () => {
        stopped = true;
        clearInterval(timer);
      };
    });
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
