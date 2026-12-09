import { Controller, Get, Param } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const suppliers = await this.prisma.supplier.findMany({
      include: {
        products: { select: { id: true, currentStock: true, unitCost: true } },
        purchaseOrders: {
          where: { status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } },
          select: { id: true, totalValue: true, expectedDelivery: true, status: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    return suppliers.map((supplier) => ({
      id: supplier.id,
      code: supplier.code,
      name: supplier.name,
      email: supplier.email,
      phone: supplier.phone,
      leadTimeDays: supplier.leadTimeDays,
      minOrderValue: supplier.minOrderValue,
      reliabilityScore: supplier.reliabilityScore,
      skuCount: supplier.products.length,
      inventoryValue: Math.round(
        supplier.products.reduce((total, product) => total + product.currentStock * product.unitCost, 0),
      ),
      openOrders: supplier.purchaseOrders.length,
      openValue: Math.round(supplier.purchaseOrders.reduce((total, po) => total + po.totalValue, 0)),
    }));
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        products: {
          select: { id: true, sku: true, name: true, category: true, currentStock: true, unitCost: true },
          orderBy: { name: 'asc' },
        },
        purchaseOrders: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: { lines: { select: { id: true } } },
        },
        emails: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
    return supplier;
  }
}
