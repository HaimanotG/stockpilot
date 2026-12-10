import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AUTONOMY_LABELS,
  DEFAULT_POLICY_CONFIG,
  HARD_BLOCK_TOOLS,
  assessPolicy,
  type PolicyConfig,
} from '@stockpilot/agent';
import { round2 } from '@stockpilot/core';
import { z } from 'zod';
import { parseOrThrow } from '../common/zod';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';

const SETTING_KEY = 'policy-center';

const updateSchema = z.object({
  level: z.number().int().min(0).max(3).optional(),
  perOrderCap: z.number().min(0).optional(),
  dailyCap: z.number().min(0).optional(),
  minReliability: z.number().min(0).max(1).optional(),
  minDeliveries: z.number().int().min(0).optional(),
  holdMinutes: z.number().int().min(0).max(1440).optional(),
  priceTolerancePct: z.number().min(0).max(100).optional(),
});

interface StoredPolicy {
  level: number;
  limits: PolicyConfig;
}

/**
 * Autonomy ladder and the level-3 policy hold (SRS §5.4, FR-42, AC-15/AC-19).
 *
 * Level 3 is the only level that may execute an external effect without an
 * approval, and only when every hard block and limit passes. A passing send is
 * held for `holdMinutes` as `SupplierEmail.status = SCHEDULED`; the owner can
 * cancel it, or it is released by the one-minute cron when the hold expires.
 */
@Injectable()
export class PolicyService {
  private readonly logger = new Logger(PolicyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
  ) {}

  async config(): Promise<StoredPolicy> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTING_KEY } });
    const stored = (row?.value ?? {}) as Partial<StoredPolicy>;
    return {
      level: Math.min(3, Math.max(0, Number(stored.level ?? 2))),
      limits: { ...DEFAULT_POLICY_CONFIG, ...(stored.limits ?? {}) },
    };
  }

  async update(body: unknown) {
    const patch = parseOrThrow(updateSchema.partial(), body, 'policy');
    const current = await this.config();
    const { level, ...limits } = patch;
    const next: StoredPolicy = {
      level: level ?? current.level,
      limits: { ...current.limits, ...limits },
    };
    await this.prisma.setting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: next as object },
      update: { value: next as object },
    });
    return next;
  }

  async overview() {
    const { level, limits } = await this.config();
    const today = new Date().toISOString().slice(0, 10);
    const [orders, dailySpend, pendingApprovals] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where: {
          OR: [
            { status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] } },
            { status: 'SENT', policyHoldUntil: { not: null } },
          ],
        },
        include: {
          supplier: { select: { id: true, name: true, allowListed: true, reliabilityScore: true } },
          emails: { select: { id: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      this.dailySpend(today),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
    ]);

    const evaluated = [];
    for (const order of orders) {
      const deliveries = await this.prisma.supplierDelivery.count({
        where: { supplierId: order.supplierId },
      });
      const decision = assessPolicy(
        {
          level: 3,
          toolName: 'send_email',
          toolClass: 'X',
          now: new Date(),
          effect: {
            poValue: order.totalValue,
            dailySpendAfter: round2(dailySpend + order.totalValue),
            supplier: {
              allowListed: order.supplier.allowListed,
              deliveries,
              reliability: order.supplier.reliabilityScore,
            },
          },
        },
        limits,
      );
      evaluated.push({
        id: order.id,
        poNumber: order.poNumber,
        status: order.status,
        supplierName: order.supplier.name,
        allowListed: order.supplier.allowListed,
        reliability: order.supplier.reliabilityScore,
        deliveries,
        totalValue: order.totalValue,
        emailCount: order.emails.length,
        holdUntil: order.policyHoldUntil,
        wouldAllow: decision.allow,
        requiresApproval: decision.requiresApproval,
        reasons: decision.reasons,
      });
    }

    return {
      level,
      label: AUTONOMY_LABELS[level],
      limits,
      hardBlocks: [...HARD_BLOCK_TOOLS],
      pendingApprovals,
      evaluated,
      ladder: [0, 1, 2, 3].map((value) => ({
        value,
        label: AUTONOMY_LABELS[value],
        description: LADDER[value],
        active: value === level,
      })),
      dailySpend: round2(dailySpend),
    };
  }

  /** Level 3: execute a send inside policy, with a cancellable hold. */
  async send(id: string) {
    const { level, limits } = await this.config();
    if (level < 3) {
      throw new BadRequestException(
        `Level 3 is required to send without approval; the workspace is at level ${level}.`,
      );
    }

    const order = await this.load(id);
    if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(order.status)) {
      throw new BadRequestException(`Order is already ${order.status.toLowerCase()}`);
    }

    const deliveries = await this.prisma.supplierDelivery.count({
      where: { supplierId: order.supplierId },
    });
    const today = new Date().toISOString().slice(0, 10);
    const dailySpend = await this.dailySpend(today);
    const decision = assessPolicy(
      {
        level: 3,
        toolName: 'send_email',
        toolClass: 'X',
        now: new Date(),
        effect: {
          poValue: order.totalValue,
          dailySpendAfter: round2(dailySpend + order.totalValue),
          supplier: {
            allowListed: order.supplier.allowListed,
            deliveries,
            reliability: order.supplier.reliabilityScore,
          },
        },
      },
      limits,
    );

    if (!decision.allow) {
      return { allowed: false, reasons: decision.reasons };
    }

    const holdUntil = new Date(decision.holdUntil ?? new Date(Date.now() + limits.holdMinutes * 60_000));
    const run = await this.prisma.agentRun.create({
      data: {
        type: 'POLICY',
        trigger: 'EVENT',
        status: 'COMPLETED',
        headline: `Policy send held: ${order.poNumber}`,
        summary: `Level 3 allowed ${order.poNumber} to ${order.supplier.name}; cancelling is possible until ${holdUntil.toISOString()}.`,
        plan: { planner: 'policy-center', level: 3 } as object,
      },
    });
    await this.prisma.agentEvent.create({
      data: {
        runId: run.id,
        seq: 1,
        phase: 'execute',
        level: 'success',
        title: `Policy allowed ${order.poNumber}`,
        detail: decision.reasons.join('; '),
      },
    });

    const schedulable = order.emails.filter((email) =>
      ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(email.status),
    );
    const emailCount = schedulable.length;
    await this.prisma.$transaction(async (tx) => {
      if (emailCount === 0) {
        await tx.supplierEmail.create({
          data: {
            supplierId: order.supplierId,
            purchaseOrderId: order.id,
            toEmail: order.supplier.email,
            subject: `Purchase order ${order.poNumber}`,
            body: composeOrderEmail(order),
            status: 'SCHEDULED',
          },
        });
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'SENT',
          approvedAt: new Date(),
          sentAt: null,
          policyHoldUntil: holdUntil,
        },
      });
      await tx.supplierEmail.updateMany({
        where: { purchaseOrderId: id, status: { in: ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'] } },
        data: { status: 'SCHEDULED' },
      });
    });

    return {
      allowed: true,
      poNumber: order.poNumber,
      holdUntil: holdUntil.toISOString(),
      emailCount: Math.max(1, emailCount),
      reasons: decision.reasons,
      runId: run.id,
    };
  }

  /** Release a held send now instead of waiting for the hold to expire. */
  async release(id: string) {
    const order = await this.load(id);
    if (!order.policyHoldUntil || order.status !== 'SENT') {
      throw new BadRequestException('Order is not in a policy hold');
    }
    return this.dispatch(order.id);
  }

  /** Cancel a held send before release. */
  async cancel(id: string) {
    const order = await this.load(id);
    if (!order.policyHoldUntil || order.status !== 'SENT') {
      throw new BadRequestException('Order is not in a policy hold');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.supplierEmail.updateMany({
        where: { purchaseOrderId: id, status: 'SCHEDULED' },
        data: { status: 'CANCELLED' },
      });
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'APPROVED', policyHoldUntil: null, sentAt: null },
      });
    });

    return { cancelled: true, poNumber: order.poNumber, status: 'APPROVED' };
  }

  /** One-minute tick: release any hold that has expired. */
  @Cron('* * * * *', { name: 'policy-hold-release' })
  async releaseDueHolds(): Promise<void> {
    const due = await this.prisma.purchaseOrder.findMany({
      where: { status: 'SENT', policyHoldUntil: { lte: new Date() } },
      select: { id: true, poNumber: true },
      take: 20,
    });
    for (const order of due) {
      try {
        await this.dispatch(order.id);
      } catch (error) {
        this.logger.error(`Could not release held send ${order.poNumber}`, error as Error);
      }
    }
  }

  // -------------------------------------------------------------------------

  private async dispatch(id: string) {
    const order = await this.load(id);
    const scheduled = order.emails.filter((email) => email.status === 'SCHEDULED');
    const messageIds: string[] = [];

    for (const email of scheduled) {
      const result = await this.integrations.getMail().send({
        to: email.toEmail,
        subject: email.subject,
        body: email.body,
      });
      messageIds.push(result.messageId);
      await this.prisma.supplierEmail.update({
        where: { id: email.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          provider: result.provider,
          providerMessageId: result.messageId,
        },
      });
    }

    await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'SENT', sentAt: new Date(), policyHoldUntil: null },
    });

    return {
      released: true,
      poNumber: order.poNumber,
      messageIds,
      sentAt: new Date().toISOString(),
    };
  }

  private async dailySpend(today: string): Promise<number> {
    const rows = await this.prisma.purchaseOrder.aggregate({
      where: {
        OR: [
          { sentAt: { gte: new Date(`${today}T00:00:00.000Z`) } },
          { policyHoldUntil: { not: null } },
        ],
        status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED'] },
      },
      _sum: { totalValue: true },
    });
    return round2(rows._sum.totalValue ?? 0);
  }

  private async load(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        emails: { orderBy: { createdAt: 'asc' } },
        lines: true,
      },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }
}

const LADDER: Record<number, string> = {
  0: 'Read only. The agent observes and explains; it cannot draft.',
  1: 'Read and draft. Purchase orders and emails wait for a human.',
  2: 'External effects queue an approval. This is the default.',
  3: 'Inside caps and the allow-list, a send may execute with a cancellable 15-minute hold.',
};


function composeOrderEmail(order: {
  poNumber: string;
  expectedDelivery: Date;
  totalValue: number;
  supplier: { name: string };
  lines: Array<{ sku: string; name: string; quantity: number; unitCost: number; lineTotal: number }>;
}): string {
  const lines = order.lines
    .map((line) => `- ${line.sku} ${line.name}: ${line.quantity} x ${line.unitCost} = ${line.lineTotal}`)
    .join('\n');
  return `Hello ${order.supplier.name},

Please confirm this purchase order ${order.poNumber}.

${lines}

Total: ${order.totalValue}
Expected delivery: ${order.expectedDelivery.toISOString().slice(0, 10)}

Thank you,
StockPilot for Northwind Mart`;
}
