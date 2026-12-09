import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalysisService } from '../analysis/analysis.service';
import { PrismaService } from '../prisma/prisma.service';

const OPEN_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'];

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
  ) {}

  async list(query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const where: Record<string, unknown> = {};

    if (query.status) where.status = { in: query.status.split(',') };
    if (query.supplierId) where.supplierId = query.supplierId;
    if (query.q) where.poNumber = { contains: query.q, mode: 'insensitive' };
    if (query.open === 'true') where.status = { in: OPEN_STATUSES };

    const [total, orders] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({
        where,
        include: {
          supplier: { select: { id: true, name: true, email: true } },
          lines: { select: { id: true, quantity: true } },
          emails: { select: { id: true, status: true } },
          _count: { select: { lines: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: orders.map((order) => ({
        id: order.id,
        poNumber: order.poNumber,
        status: order.status,
        supplierId: order.supplier.id,
        supplierName: order.supplier.name,
        supplierEmail: order.supplier.email,
        totalValue: order.totalValue,
        expectedDelivery: order.expectedDelivery,
        createdAt: order.createdAt,
        sentAt: order.sentAt,
        lineCount: order._count.lines,
        unitCount: order.lines.reduce((total, line) => total + line.quantity, 0),
        emailStatus: order.emails[0]?.status ?? null,
        isLate:
          OPEN_STATUSES.includes(order.status) &&
          order.expectedDelivery < new Date(new Date().toISOString().slice(0, 10)),
      })),
      total,
      page,
      pageSize,
      stats: await this.stats(),
    };
  }

  async detail(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        lines: { include: { product: { select: { id: true, sku: true, name: true, unit: true } } } },
        emails: true,
        followUps: { orderBy: { scheduledFor: 'asc' } },
        approval: { select: { id: true, status: true, title: true, createdAt: true, decidedAt: true } },
        agentRun: { select: { id: true, type: true, status: true, startedAt: true } },
      },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  async receive(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'RECEIVED') throw new BadRequestException('Order already received');
    if (order.status === 'CANCELLED' || order.status === 'DRAFT') {
      throw new BadRequestException(`Cannot receive an order in ${order.status} status`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      for (const line of order.lines) {
        const product = await tx.product.findUnique({ where: { id: line.productId } });
        if (!product) continue;
        await tx.product.update({
          where: { id: line.productId },
          data: {
            currentStock: product.currentStock + line.quantity,
            onOrder: Math.max(0, product.onOrder - line.quantity),
          },
        });
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'RECEIVED', receivedAt: new Date() },
        include: { supplier: true, lines: true },
      });

      await tx.deliveryFollowUp.updateMany({
        where: { purchaseOrderId: id, status: 'SCHEDULED' },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });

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
            level: 'success',
            title: `Delivery received: ${order.poNumber}`,
            detail: `${order.lines.length} lines added to stock from ${updated.supplier.name}.`,
          },
        });
      }

      return updated;
    });

    this.analysis.invalidate();
    return result;
  }

  async cancel(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    if (['RECEIVED', 'CANCELLED'].includes(order.status)) {
      throw new BadRequestException(`Order is already ${order.status.toLowerCase()}`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // Only orders that had reached the supplier contributed to on-order units.
      if (['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(order.status)) {
        for (const line of order.lines) {
          const product = await tx.product.findUnique({ where: { id: line.productId } });
          if (!product) continue;
          await tx.product.update({
            where: { id: line.productId },
            data: { onOrder: Math.max(0, product.onOrder - line.quantity) },
          });
        }
      }
      await tx.supplierEmail.updateMany({
        where: { purchaseOrderId: id, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
      return tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
    });

    this.analysis.invalidate();
    return result;
  }

  async stats() {
    const groups = await this.prisma.purchaseOrder.groupBy({
      by: ['status'],
      _count: { _all: true },
      _sum: { totalValue: true },
    });
    return groups.map((group) => ({
      status: group.status,
      count: group._count._all,
      value: Math.round(group._sum.totalValue ?? 0),
    }));
  }
}
