import { Controller, Get, Param, Query } from '@nestjs/common';
import { buildDailySeries, toDateKey, type RiskLevel } from '@stockpilot/core';
import { addDays } from '@stockpilot/core';
import { AnalysisService, toAnalysisCard } from '../analysis/analysis.service';
import { todayKey } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly analysis: AnalysisService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  async list(@Query() query: Record<string, string | undefined>) {
    const portfolio = await this.analysis.getPortfolio();
    const q = (query.q ?? '').trim().toLowerCase();
    const risks = (query.risk ?? '')
      .split(',')
      .map((r) => r.trim().toUpperCase())
      .filter(Boolean) as RiskLevel[];
    const category = query.category;
    const abc = query.abc;
    const supplierId = query.supplierId;
    const actionable = query.actionable === 'true';
    const sort = query.sort ?? 'urgency';
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));

    let items = portfolio.analyses;
    if (q) {
      items = items.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.sku.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q),
      );
    }
    if (risks.length > 0) items = items.filter((a) => risks.includes(a.risk));
    if (category) items = items.filter((a) => a.category === category);
    if (abc) items = items.filter((a) => a.abcClass === abc);
    if (supplierId) items = items.filter((a) => a.supplier.id === supplierId);
    if (actionable) items = items.filter((a) => a.suggestedQty > 0 || a.deadStock);

    const sorters: Record<string, (a: typeof items[number], b: typeof items[number]) => number> = {
      urgency: (a, b) => b.urgencyScore - a.urgencyScore,
      name: (a, b) => a.name.localeCompare(b.name),
      daysOfCover: (a, b) => a.daysOfCover - b.daysOfCover,
      value: (a, b) => b.currentStock * b.unitCost - a.currentStock * a.unitCost,
      velocity: (a, b) => b.velocity - a.velocity,
      orderValue: (a, b) => b.orderValue - a.orderValue,
    };
    items = [...items].sort(sorters[sort] ?? sorters.urgency);

    const total = items.length;
    const start = (page - 1) * pageSize;

    const categories = [...new Set(portfolio.analyses.map((a) => a.category))].sort();

    return {
      items: items.slice(start, start + pageSize).map(toAnalysisCard),
      total,
      page,
      pageSize,
      categories,
      summary: portfolio.summary,
      generatedAt: portfolio.generatedAt,
    };
  }

  @Get('categories')
  async categories() {
    const portfolio = await this.analysis.getPortfolio();
    const map = new Map<string, { category: string; skus: number; atRisk: number; value: number }>();
    for (const analysis of portfolio.analyses) {
      const entry = map.get(analysis.category) ?? {
        category: analysis.category,
        skus: 0,
        atRisk: 0,
        value: 0,
      };
      entry.skus += 1;
      if (analysis.risk !== 'LOW') entry.atRisk += 1;
      entry.value += analysis.currentStock * analysis.unitCost;
      map.set(analysis.category, entry);
    }
    return [...map.values()].sort((a, b) => b.value - a.value);
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const analysis = await this.analysis.getAnalysis(id);
    const today = todayKey();
    const since = addDays(today, -89);

    const [sales, purchaseOrders] = await Promise.all([
      this.prisma.salesRecord.findMany({
        where: { productId: id, date: { gte: new Date(`${since}T00:00:00.000Z`) } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.purchaseOrder.findMany({
        where: { lines: { some: { productId: id } } },
        include: { supplier: { select: { id: true, name: true } }, lines: true },
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
    ]);

    const series = buildDailySeries(
      sales.map((sale) => ({ date: toDateKey(sale.date), quantity: sale.quantity })),
      today,
      90,
    );

    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const forecast = analysis.forecast.daily.map((value, index) => {
      const date = addDays(today, index + 1);
      const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
      return { date, day: weekdays[day], units: Math.round(value * 10) / 10 };
    });

    return {
      analysis,
      series,
      forecast,
      purchaseOrders: purchaseOrders.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        status: po.status,
        supplierName: po.supplier.name,
        totalValue: po.totalValue,
        expectedDelivery: po.expectedDelivery,
        createdAt: po.createdAt,
        quantity: po.lines.filter((line) => line.productId === id).reduce((t, line) => t + line.quantity, 0),
      })),
      today,
    };
  }
}
