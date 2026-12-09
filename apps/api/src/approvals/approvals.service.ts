import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { addDays, toDateKey } from '@stockpilot/core';
import { AnalysisService } from '../analysis/analysis.service';
import { todayKey } from '../common/dates';
import { appConfig } from '../config/app-config';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';

export interface ExecutionReceipt {
  poNumber: string;
  orderStatus: string;
  emailStatus: string;
  messageId?: string;
  error?: string;
  followUpDate?: string;
}

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly analysis: AnalysisService,
  ) {}

  async list(query: Record<string, string | undefined>) {
    const where = query.status ? { status: query.status } : {};
    const approvals = await this.prisma.approvalRequest.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
      include: {
        _count: { select: { purchaseOrders: true, emails: true } },
        run: { select: { id: true, type: true, status: true } },
      },
    });
    return {
      items: approvals.map((approval) => ({
        id: approval.id,
        type: approval.type,
        status: approval.status,
        title: approval.title,
        summary: approval.summary,
        rationale: approval.rationale,
        createdAt: approval.createdAt,
        decidedAt: approval.decidedAt,
        decidedBy: approval.decidedBy,
        poCount: approval._count.purchaseOrders,
        emailCount: approval._count.emails,
        payload: approval.payload,
        run: approval.run,
      })),
      pending: approvals.filter((a) => a.status === 'PENDING').length,
    };
  }

  async detail(id: string) {
    const approval = await this.prisma.approvalRequest.findUnique({
      where: { id },
      include: {
        purchaseOrders: {
          include: {
            supplier: true,
            lines: { orderBy: { lineTotal: 'desc' } },
            followUps: { orderBy: { scheduledFor: 'asc' } },
          },
          orderBy: { poNumber: 'asc' },
        },
        emails: { orderBy: { createdAt: 'asc' } },
        run: {
          select: {
            id: true,
            type: true,
            status: true,
            headline: true,
            summary: true,
            startedAt: true,
            finishedAt: true,
          },
        },
      },
    });
    if (!approval) throw new NotFoundException('Approval request not found');
    return approval;
  }

  async approve(id: string, user: { name: string }) {
    // Claim the approval atomically so a double-click cannot send twice.
    const claimed = await this.prisma.approvalRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'APPROVED', decidedAt: new Date(), decidedBy: user.name },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('This approval has already been decided.');
    }

    const approval = await this.detail(id);
    const today = todayKey();
    const mail = this.integrations.getMail();
    const calendar = this.integrations.getCalendar();
    const receipts: ExecutionReceipt[] = [];

    try {
      if (approval.type === 'SUPPLIER_FOLLOWUP') {
        for (const email of approval.emails) {
          const receipt: ExecutionReceipt = {
            poNumber: approval.purchaseOrders.find((po) => po.id === email.purchaseOrderId)?.poNumber ?? email.subject,
            orderStatus: 'UNCHANGED',
            emailStatus: 'SENT',
          };
          try {
            const sent = await mail.send({ to: email.toEmail, subject: email.subject, body: email.body });
            await this.prisma.supplierEmail.update({
              where: { id: email.id },
              data: {
                status: 'SENT',
                sentAt: new Date(),
                provider: sent.provider,
                providerMessageId: sent.messageId,
              },
            });
            receipt.emailStatus = 'SENT';
            receipt.messageId = sent.messageId;

            if (email.purchaseOrderId) {
              const chaseDate = addDays(today, 2);
              const event = await calendar.createReminder({
                title: `Chase again: ${receipt.poNumber}`,
                description: `Second follow-up scheduled automatically after the first chase was sent for ${receipt.poNumber}.`,
                date: chaseDate,
              });
              await this.prisma.deliveryFollowUp.create({
                data: {
                  purchaseOrderId: email.purchaseOrderId,
                  scheduledFor: new Date(`${chaseDate}T09:00:00.000Z`),
                  calendarEventId: event.eventId,
                  status: 'SCHEDULED',
                  note: 'Second supplier chase',
                },
              });
              receipt.followUpDate = chaseDate;
            }
          } catch (error) {
            this.logger.error(`Follow-up email failed for ${email.id}`, error as Error);
            await this.prisma.supplierEmail.update({
              where: { id: email.id },
              data: { status: 'FAILED', error: (error as Error).message },
            });
            receipt.emailStatus = 'FAILED';
            receipt.error = (error as Error).message;
          }
          receipts.push(receipt);
        }
      } else {
        for (const order of approval.purchaseOrders) {
          const email = approval.emails.find((candidate) => candidate.purchaseOrderId === order.id);
          const receipt: ExecutionReceipt = {
            poNumber: order.poNumber,
            orderStatus: 'APPROVED',
            emailStatus: email?.status ?? 'NONE',
          };

          await this.prisma.purchaseOrder.update({
            where: { id: order.id },
            data: { status: 'APPROVED', approvedAt: new Date() },
          });

          if (email && appConfig.autoSendApprovedEmails) {
            try {
              const sent = await mail.send({
                to: email.toEmail,
                subject: email.subject,
                body: email.body,
              });
              await this.prisma.supplierEmail.update({
                where: { id: email.id },
                data: {
                  status: 'SENT',
                  sentAt: new Date(),
                  provider: sent.provider,
                  providerMessageId: sent.messageId,
                },
              });
              await this.prisma.purchaseOrder.update({
                where: { id: order.id },
                data: { status: 'SENT', sentAt: new Date() },
              });

              // The supplier now owes us these units: count them as on-order.
              for (const line of order.lines) {
                await this.prisma.product.update({
                  where: { id: line.productId },
                  data: { onOrder: { increment: line.quantity } },
                });
              }

              const expected = toDateKey(order.expectedDelivery);
              const followUpDate = addDays(expected, 1) > addDays(today, 1) ? addDays(expected, 1) : addDays(today, 1);
              const event = await calendar.createReminder({
                title: `Delivery check: ${order.poNumber} — ${order.supplier.name}`,
                description: `Confirm delivery of ${order.poNumber} from ${order.supplier.name}. Expected ${expected}. ${order.lines.length} lines, total ${formatMoney(order.totalValue)}.`,
                date: followUpDate,
              });
              await this.prisma.deliveryFollowUp.create({
                data: {
                  purchaseOrderId: order.id,
                  scheduledFor: new Date(`${followUpDate}T09:00:00.000Z`),
                  calendarEventId: event.eventId,
                  status: 'SCHEDULED',
                  note: 'Confirm delivery window',
                },
              });

              receipt.orderStatus = 'SENT';
              receipt.emailStatus = 'SENT';
              receipt.messageId = sent.messageId;
              receipt.followUpDate = followUpDate;
            } catch (error) {
              this.logger.error(`Supplier email failed for ${order.poNumber}`, error as Error);
              await this.prisma.supplierEmail.update({
                where: { id: email.id },
                data: { status: 'FAILED', error: (error as Error).message },
              });
              receipt.orderStatus = 'APPROVED';
              receipt.emailStatus = 'FAILED';
              receipt.error = (error as Error).message;
            }
          } else if (email) {
            receipt.emailStatus = 'HELD';
          }

          receipts.push(receipt);
        }
      }

      await this.analysis.invalidate();
      await this.logRun(
        approval.runId,
        'execution',
        'Approval executed',
        receipts
          .map((receipt) => `${receipt.poNumber}: ${receipt.orderStatus} / email ${receipt.emailStatus}`)
          .join(' · '),
        receipts.some((receipt) => receipt.emailStatus === 'FAILED') ? 'warn' : 'success',
        { receipts },
      );
      await this.finishRun(approval.runId);
    } catch (error) {
      await this.logRun(approval.runId, 'error', 'Approval execution failed', (error as Error).message, 'error');
      throw error;
    }

    return { approval: await this.detail(id), receipts };
  }

  async reject(id: string, note: string | undefined, user: { name: string }) {
    const claimed = await this.prisma.approvalRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        decidedAt: new Date(),
        decidedBy: user.name,
        decisionNote: note ?? null,
      },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('This approval has already been decided.');
    }

    const approval = await this.detail(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.updateMany({
        where: { approvalId: id, status: { in: ['DRAFT', 'PENDING_APPROVAL'] } },
        data: { status: 'CANCELLED' },
      });
      await tx.supplierEmail.updateMany({
        where: { approvalId: id, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
    });

    await this.logRun(
      approval.runId,
      'decision',
      'Approval rejected',
      note?.trim() || 'No reason provided. Draft purchase orders were cancelled; nothing was sent.',
      'warn',
    );
    await this.finishRun(approval.runId);

    return { approval: await this.detail(id) };
  }

  private async logRun(
    runId: string | null,
    phase: string,
    title: string,
    detail: string,
    level: 'info' | 'success' | 'warn' | 'error',
    payload?: unknown,
  ) {
    if (!runId) return;
    const last = await this.prisma.agentEvent.findFirst({
      where: { runId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });
    await this.prisma.agentEvent.create({
      data: {
        runId,
        seq: (last?.seq ?? 0) + 1,
        phase,
        title,
        detail,
        level,
        payload: payload === undefined ? undefined : (payload as object),
      },
    });
  }

  private async finishRun(runId: string | null) {
    if (!runId) return;
    await this.prisma.agentRun.update({
      where: { id: runId },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });
  }
}

function formatMoney(value: number): string {
  return `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;
}
