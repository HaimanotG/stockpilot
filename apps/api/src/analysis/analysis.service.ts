import { Injectable, NotFoundException } from '@nestjs/common';
import {
  analyzePortfolio,
  type Policy,
  type PortfolioSummary,
  type ProductAnalysis,
  type ProductSnapshot,
} from '@stockpilot/core';
import { todayKey } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  loadProductSnapshot,
  loadProductSnapshots,
} from './portfolio-source';

export interface Portfolio {
  analyses: ProductAnalysis[];
  summary: PortfolioSummary;
  snapshots: ProductSnapshot[];
  policy: Policy;
  generatedAt: string;
  today: string;
}

const CACHE_TTL_MS = 45_000;

@Injectable()
export class AnalysisService {
  private cache: (Portfolio & { cachedAt: number }) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  invalidate(): void {
    this.cache = null;
  }

  async getPortfolio(force = false): Promise<Portfolio> {
    if (!force && this.cache && Date.now() - this.cache.cachedAt < CACHE_TTL_MS) {
      const { cachedAt: _cachedAt, ...portfolio } = this.cache;
      return portfolio;
    }

    const today = todayKey();
    const [policy, snapshots] = await Promise.all([
      this.settings.getPolicy(),
      loadProductSnapshots(this.prisma, today),
    ]);

    const { analyses, summary } = analyzePortfolio(snapshots, policy, today);
    const portfolio: Portfolio = {
      analyses,
      summary,
      snapshots,
      policy,
      generatedAt: new Date().toISOString(),
      today,
    };
    this.cache = { ...portfolio, cachedAt: Date.now() };
    return portfolio;
  }

  async getAnalysis(productId: string): Promise<ProductAnalysis> {
    const portfolio = await this.getPortfolio();
    const found = portfolio.analyses.find((a) => a.productId === productId);
    if (found) return found;

    const snapshot = await loadProductSnapshot(this.prisma, productId);
    if (!snapshot) throw new NotFoundException('Product not found');

    const { analyses } = analyzePortfolio([snapshot], portfolio.policy, portfolio.today);
    return analyses[0];
  }

  async getAnalysisBySku(sku: string): Promise<ProductAnalysis> {
    const portfolio = await this.getPortfolio();
    const match = portfolio.analyses.find((a) => a.sku.toLowerCase() === sku.toLowerCase());
    if (!match) throw new NotFoundException(`No product with SKU ${sku}`);
    return match;
  }
}

/** Compact shape used by list views and the dashboard. */
export function toAnalysisCard(analysis: ProductAnalysis) {
  return {
    productId: analysis.productId,
    sku: analysis.sku,
    name: analysis.name,
    category: analysis.category,
    unit: analysis.unit,
    risk: analysis.risk,
    abcClass: analysis.abcClass,
    urgencyScore: analysis.urgencyScore,
    currentStock: analysis.currentStock,
    onOrder: analysis.onOrder,
    daysOfCover: analysis.daysOfCover,
    velocity: analysis.velocity,
    trendPct: analysis.trendPct,
    suggestedQty: analysis.suggestedQty,
    orderValue: analysis.orderValue,
    revenueAtRisk: analysis.revenueAtRisk,
    leadTimeDays: analysis.leadTimeDays,
    projectedStockoutDate: analysis.projectedStockoutDate,
    supplierId: analysis.supplier.id,
    supplierName: analysis.supplier.name,
    confidence: analysis.confidence,
    deadStock: analysis.deadStock,
  };
}
