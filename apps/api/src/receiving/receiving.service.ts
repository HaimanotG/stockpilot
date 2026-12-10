import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { addDays, round2, threeWayMatch, type MatchResult } from '@stockpilot/core';
import { AnalysisService } from '../analysis/analysis.service';
import { writeStock } from '../common/stock';
import { PrismaService } from '../prisma/prisma.service';

export interface ReceiptLineInput {
  sku: string;
  quantity: number;
}

export interface InvoiceInput {
  number?: string;
  total?: number;
  lines: Array<{ sku: string; quantity: number; unitPrice: number }>;
}

export interface ReceiveInput {
  lines?: ReceiptLineInput[];
  invoice?: InvoiceInput;
  confirm?: boolean;
}

/**
 * Receiving and three-way match (SRS FR-37–FR-40).
 *
 * Preview runs the core matcher against the PO's *remaining* quantities, so a
 * second partial delivery is compared with what is still owed rather than with
 * the original order. Nothing is written until `confirm` is true and the match
 * is clean; a dirty match persists one exception row per discrepancy and leaves
 * stock, on-order and the PO untouched.
 */
@Injectable()
export class ReceivingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
  ) {}

  async workspace(id: string) {
    const order = await this.openOrder(id);
    return {
      order: {
        id: order.id,
        poNumber: order.poNumber,
        status: order.status,
        supplierName: order.supplier.name,
        expectedDelivery: order.expectedDelivery,
        sentAt: order.sentAt,
        createdAt: order.createdAt,
        leadTimeDays: order.supplier.leadTimeDays,
      },
      lines: order.lines.map((line) => ({
        sku: line.sku,
        name: line.name,
        unit: line.product.unit,
        ordered: line.quantity,
        received: line.receivedQuantity,
        remaining: round2(line.quantity - line.receivedQuantity),
        unitCost: line.unitCost,
      })),
      openExceptions: await this.prisma.receivingException.count({
        where: { purchaseOrderId: id, status: 'OPEN' },
      }),
    };
  }

  async listOpenOrders() {
    const orders = await this.prisma.purchaseOrder.findMany({
      where: { status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } },
      include: {
        supplier: { select: { name: true, leadTimeDays: true } },
        lines: { select: { quantity: true, receivedQuantity: true } },
      },
      orderBy: { expectedDelivery: 'asc' },
      take: 50,
    });
    return orders.map((order) => ({
      id: order.id,
      poNumber: order.poNumber,
      status: order.status,
      supplierName: order.supplier.name,
      expectedDelivery: order.expectedDelivery,
      orderedUnits: order.lines.reduce((sum, line) => sum + line.quantity, 0),
      remainingUnits: order.lines.reduce(
        (sum, line) => sum + Math.max(0, line.quantity - line.receivedQuantity),
        0,
      ),
    }));
  }

  async preview(id: string, input: ReceiveInput) {
    const order = await this.openOrder(id);
    const match = await this.match(order, input);
    return { applied: false, matched: match.ok, match };
  }

  async apply(id: string, input: ReceiveInput) {
    const order = await this.openOrder(id);
    const match = await this.match(order, input);
    if (!match.ok) {
      const created = await this.recordExceptions(order, input, match);
      return {
        applied: false,
        matched: false,
        match,
        exceptions: created,
        message: `${match.exceptions.length} exception(s) raised. Nothing was received; resolve them in the queue.`,
      };
    }

    const receipt = this.receiptQuantities(order, input);
    const totalReceived = [...receipt.values()].reduce((sum, value) => sum + value, 0);
    if (totalReceived <= 0) throw new BadRequestException('The receipt has no positive quantity');

    const invoiceNumber = input.invoice?.number?.trim() || null;
    if (invoiceNumber) {
      const duplicate = await this.prisma.purchaseOrder.findFirst({
        where: { invoiceNumber, id: { not: id } },
        select: { poNumber: true },
      });
      if (duplicate) {
        throw new BadRequestException(
          `Invoice ${invoiceNumber} was already applied to ${duplicate.poNumber}`,
        );
      }
    }

    const now = new Date();
    let receivedValue = 0;
    const result = await this.prisma.$transaction(async (tx) => {
      for (const line of order.lines) {
        const qty = receipt.get(line.sku) ?? 0;
        if (qty <= 0) continue;
        await writeStock(tx, line.productId, { onHandDelta: qty, onOrderDelta: -qty });
        await tx.purchaseOrderLine.update({
          where: { id: line.id },
          data: { receivedQuantity: round2(line.receivedQuantity + qty) },
        });
        receivedValue += qty * line.unitCost;

        const promisedDays = order.supplier.leadTimeDays;
        const actualDays = this.actualDays(order.sentAt ?? order.createdAt, now);
        await tx.supplierDelivery.create({
          data: {
            supplierId: order.supplierId,
            productId: line.productId,
            purchaseOrderId: order.id,
            promisedDays,
            actualDays,
            fillRate: round2(Math.min(1.5, qty / Math.max(1, line.quantity - line.receivedQuantity))),
            receivedAt: now,
          },
        });
      }

      const fullyReceived = order.lines.every(
        (line) => line.receivedQuantity + (receipt.get(line.sku) ?? 0) + 1e-9 >= line.quantity,
      );

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          receivedAt: fullyReceived ? now : order.receivedAt,
          receivedValue: round2(order.receivedValue + receivedValue),
          invoiceNumber: invoiceNumber ?? order.invoiceNumber,
        },
        include: { supplier: true, lines: true },
      });

      if (fullyReceived) {
        await tx.deliveryFollowUp.updateMany({
          where: { purchaseOrderId: id, status: 'SCHEDULED' },
          data: { status: 'COMPLETED', completedAt: now },
        });
      }

      if (order.agentRunId) {
        const last = await tx.agentEvent.findFirst({
          where: { runId: order.agentRunId },
          orderBy: { seq: 'desc' },
        });
        await tx.agentEvent.create({
          data: {
            runId: order.agentRunId,
            seq: (last?.seq ?? 0) + 1,
            phase: 'delivery',
            level: fullyReceived ? 'success' : 'info',
            title: `Receipt matched: ${order.poNumber}`,
            detail: `${round2(receivedValue)} of goods received from ${updated.supplier.name}; three-way match clean.`,
          },
        });
      }

      return updated;
    });

    this.analysis.invalidate();

    return {
      applied: true,
      matched: true,
      match,
      status: result.status,
      receivedValue: round2(receivedValue),
      receivedUnits: round2(totalReceived),
      invoiceNumber,
      exceptions: [],
    };
  }

  async exceptions(status = 'OPEN') {
    const rows = await this.prisma.receivingException.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      poNumber: row.poNumber,
      invoiceNumber: row.invoiceNumber,
      type: row.type,
      sku: row.sku,
      expected: row.expected,
      actual: row.actual,
      evidence: row.evidence,
      proposedAction: row.proposedAction,
      status: row.status,
      resolutionNote: row.resolutionNote,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
    }));
  }

  async resolve(id: string, note: string) {
    const trimmed = note.trim();
    if (trimmed.length < 3) throw new BadRequestException('A resolution note is required');
    const row = await this.prisma.receivingException.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Exception not found');
    if (row.status !== 'OPEN') throw new BadRequestException('Exception already resolved');
    return this.prisma.receivingException.update({
      where: { id },
      data: { status: 'RESOLVED', resolutionNote: trimmed, resolvedAt: new Date() },
    });
  }

  // -------------------------------------------------------------------------

  private async openOrder(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        lines: { include: { product: { select: { unit: true } } }, orderBy: { sku: 'asc' } },
      },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'DRAFT' || order.status === 'PENDING_APPROVAL') {
      throw new BadRequestException(`Cannot receive an order in ${order.status} status`);
    }
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
    return order;
  }

  private async match(
    order: Awaited<ReturnType<ReceivingService['openOrder']>>,
    input: ReceiveInput,
  ): Promise<MatchResult> {
    const receipt = this.receiptQuantities(order, input);
    const seenInvoiceNumbers = (
      await this.prisma.purchaseOrder.findMany({
        where: { invoiceNumber: { not: null } },
        select: { invoiceNumber: true },
      })
    )
      .map((row) => row.invoiceNumber)
      .filter((value): value is string => Boolean(value));

    return threeWayMatch({
      poLines: order.lines
        .map((line) => ({
          sku: line.sku,
          quantity: round2(line.quantity - line.receivedQuantity),
          unitPrice: line.unitCost,
        }))
        .filter((line) => line.quantity > 0),
      receiptLines: [...receipt.entries()]
        .filter(([, quantity]) => quantity > 0)
        .map(([sku, quantity]) => ({ sku, quantity })),
      invoiceLines: (input.invoice?.lines ?? []).map((line) => ({
        sku: line.sku,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
      })),
      invoiceNumber: input.invoice?.number,
      seenInvoiceNumbers,
      invoiceTotal: input.invoice?.total,
    });
  }

  /** Manual entry wins; otherwise the remaining quantity is assumed received. */
  private receiptQuantities(
    order: Awaited<ReturnType<ReceivingService['openOrder']>>,
    input: ReceiveInput,
  ): Map<string, number> {
    const supplied = new Map((input.lines ?? []).map((line) => [line.sku, line.quantity]));
    const quantities = new Map<string, number>();
    for (const line of order.lines) {
      const remaining = round2(line.quantity - line.receivedQuantity);
      quantities.set(line.sku, supplied.get(line.sku) ?? remaining);
    }
    return quantities;
  }

  private async recordExceptions(
    order: Awaited<ReturnType<ReceivingService['openOrder']>>,
    input: ReceiveInput,
    match: MatchResult,
  ) {
    const data = match.exceptions.map((exception) => ({
      purchaseOrderId: order.id,
      poNumber: order.poNumber,
      invoiceNumber: input.invoice?.number ?? null,
      type: exception.type,
      sku: exception.sku ?? null,
      expected: exception.expected ?? null,
      actual: exception.actual ?? null,
      evidence: exception.evidence,
      proposedAction: this.proposedAction(exception.type),
    }));
    await this.prisma.receivingException.createMany({ data });
    return data;
  }

  private proposedAction(type: string): string {
    switch (type) {
      case 'SHORT':
        return 'Receive the short quantity, keep the PO open for the remainder, and notify the supplier.';
      case 'OVER':
        return 'Reject the excess or raise a credit note before accepting the delivery.';
      case 'PRICE_VARIANCE':
        return 'Hold the invoice and ask the supplier for a credit or a corrected invoice.';
      case 'WRONG_ITEM':
        return 'Quarantine the item and request a replacement against the PO.';
      case 'MISSING_LINE':
        return 'Keep the line open and request the missing item on the next delivery.';
      case 'TOTAL_MISMATCH':
        return 'Ask the supplier to reissue the invoice with the correct total.';
      case 'DUPLICATE_INVOICE':
        return 'Reject the duplicate and check whether payment already ran.';
      default:
        return 'Review the evidence before accepting the delivery.';
    }
  }

  private actualDays(since: Date, now: Date): number {
    return Math.max(1, Math.round((now.getTime() - since.getTime()) / 86_400_000));
  }
}

/** Exposed for the exceptions page and the phase brief. */
export function nextExpectedDelivery(from: Date, days: number): string {
  return addDays(from.toISOString().slice(0, 10), days);
}
