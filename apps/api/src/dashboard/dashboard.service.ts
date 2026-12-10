import { Injectable } from '@nestjs/common';
import { addDays, type RiskLevel } from '@stockpilot/core';
import { AnalysisService, toAnalysisCard } from '../analysis/analysis.service';
import { todayKey } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { computeRoi } from './roi';

const OPEN_PO_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'];
const RISK_ORDER: Record<RiskLevel, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
  ) {}

  async getDashboard() {
    const today = todayKey();
    const portfolio = await this.analysis.getPortfolio();
    const roi = computeRoi(portfolio);
    const { analyses, summary, snapshots } = portfolio;

    const trendStart = addDays(today, -29);
    const trendMap = new Map<string, { units: number; revenue: number }>();
    for (let i = 29; i >= 0; i--) trendMap.set(addDays(today, -i), { units: 0, revenue: 0 });
    for (const snapshot of snapshots) {
      for (const sale of snapshot.sales) {
        if (sale.date < trendStart) continue;
        const bucket = trendMap.get(sale.date);
        if (!bucket) continue;
        bucket.units += sale.quantity;
        bucket.revenue += sale.revenue ?? sale.quantity * snapshot.unitPrice;
      }
    }
    const trend = [...trendMap.entries()].map(([date, value]) => ({
      date,
      units: Math.round(value.units),
      revenue: Math.round(value.revenue),
    }));

    const last7 = new Set(Array.from({ length: 7 }, (_, i) => addDays(today, -i)));
    const fastMovers = snapshots
      .map((snapshot) => {
        let units7 = 0;
        let revenue7 = 0;
        for (const sale of snapshot.sales) {
          if (!last7.has(sale.date)) continue;
          units7 += sale.quantity;
          revenue7 += sale.revenue ?? sale.quantity * snapshot.unitPrice;
        }
        const analysis = analyses.find((a) => a.productId === snapshot.id);
        return {
          productId: snapshot.id,
          sku: snapshot.sku,
          name: snapshot.name,
          category: snapshot.category,
          unit: snapshot.unit,
          units7: Math.round(units7),
          revenue7: Math.round(revenue7),
          trendPct: analysis?.trendPct ?? 0,
          abcClass: analysis?.abcClass ?? 'C',
          risk: analysis?.risk ?? 'LOW',
          currentStock: snapshot.currentStock,
          daysOfCover: analysis?.daysOfCover ?? 0,
          leadTimeDays: snapshot.supplier.leadTimeDays,
        };
      })
      .sort((a, b) => b.revenue7 - a.revenue7)
      .slice(0, 6);

    const categoryMap = new Map<
      string,
      { category: string; skus: number; inventoryValue: number; atRisk: number; units: number }
    >();
    for (const snapshot of snapshots) {
      const entry = categoryMap.get(snapshot.category) ?? {
        category: snapshot.category,
        skus: 0,
        inventoryValue: 0,
        atRisk: 0,
        units: 0,
      };
      const analysis = analyses.find((a) => a.productId === snapshot.id);
      entry.skus += 1;
      entry.inventoryValue += snapshot.currentStock * snapshot.unitCost;
      entry.units += snapshot.currentStock;
      if (analysis && analysis.risk !== 'LOW') entry.atRisk += 1;
      categoryMap.set(snapshot.category, entry);
    }
    const categories = [...categoryMap.values()]
      .map((c) => ({ ...c, inventoryValue: Math.round(c.inventoryValue) }))
      .sort((a, b) => b.inventoryValue - a.inventoryValue);

    const risk = analyses
      .filter((a) => a.risk !== 'LOW')
      .sort(
        (a, b) =>
          RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || b.urgencyScore - a.urgencyScore,
      )
      .slice(0, 8)
      .map(toAnalysisCard);

    const recommendations = analyses
      .filter((a) => a.suggestedQty > 0)
      .slice(0, 6)
      .map(toAnalysisCard);

    const [activity, pendingApprovals, poGroups, delayedOrders, lastRun] = await Promise.all([
      this.prisma.agentEvent.findMany({
        take: 12,
        orderBy: { createdAt: 'desc' },
        include: { run: { select: { id: true, type: true, status: true } } },
      }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.purchaseOrder.groupBy({
        by: ['status'],
        _count: { _all: true },
        _sum: { totalValue: true },
      }),
      this.prisma.purchaseOrder.count({
        where: {
          status: { in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] },
          expectedDelivery: { lt: new Date(`${today}T00:00:00.000Z`) },
        },
      }),
      this.prisma.agentRun.findFirst({
        orderBy: { startedAt: 'desc' },
        select: {
          id: true,
          type: true,
          status: true,
          trigger: true,
          headline: true,
          summary: true,
          startedAt: true,
          finishedAt: true,
        },
      }),
    ]);

    const openStatusCounts = poGroups
      .filter((group) => OPEN_PO_STATUSES.includes(group.status))
      .reduce((total, group) => total + group._count._all, 0);
    const openValue = poGroups
      .filter((group) => OPEN_PO_STATUSES.includes(group.status))
      .reduce((total, group) => total + (group._sum.totalValue ?? 0), 0);

    return {
      summary,
      trend,
      risk,
      recommendations,
      fastMovers,
      categories,
      activity: activity.map((event) => ({
        id: event.id,
        title: event.title,
        detail: event.detail,
        level: event.level,
        phase: event.phase,
        createdAt: event.createdAt,
        runId: event.runId,
        runType: event.run?.type,
        runStatus: event.run?.status,
      })),
      approvals: { pending: pendingApprovals },
      purchaseOrders: {
        open: openStatusCounts,
        delayed: delayedOrders,
        openValue: Math.round(openValue),
        byStatus: poGroups.map((group) => ({
          status: group.status,
          count: group._count._all,
          value: Math.round(group._sum.totalValue ?? 0),
        })),
      },
      lastRun,
      roi,
      policy: portfolio.policy,
      generatedAt: portfolio.generatedAt,
      today,
    };
  }
}
