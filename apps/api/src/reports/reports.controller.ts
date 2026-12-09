import { Controller, Get, Param, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query('limit') limit?: string) {
    const take = Math.min(60, Math.max(1, Number(limit) || 20));
    const [items, total] = await Promise.all([
      this.prisma.report.findMany({ orderBy: { createdAt: 'desc' }, take }),
      this.prisma.report.count(),
    ]);
    return {
      items: items.map((report) => ({
        id: report.id,
        date: report.date,
        type: report.type,
        title: report.title,
        metrics: report.metrics,
        runId: report.runId,
        createdAt: report.createdAt,
      })),
      total,
    };
  }

  @Get('latest')
  async latest() {
    const report = await this.prisma.report.findFirst({ orderBy: { createdAt: 'desc' } });
    return { report };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    return this.prisma.report.findUnique({ where: { id } });
  }
}
