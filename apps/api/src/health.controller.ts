import { Controller, Get } from '@nestjs/common';
import { appConfig } from './config/app-config';
import { Public } from './common/public.decorator';
import { checkStockConsistency } from './common/stock';
import { PrismaService } from './prisma/prisma.service';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async health() {
    let database = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    return {
      status: database === 'up' ? 'ok' : 'degraded',
      database,
      ai: appConfig.gemini.apiKey ? 'gemini' : 'template',
      google: appConfig.google.mode,
      time: new Date().toISOString(),
    };
  }

  /**
   * Guard against stock drift. Every Product aggregate must equal the sum of its
   * StockLevel rows; writeStock() is the only sanctioned writer.
   */
  @Get('consistency')
  async consistency() {
    const { checked, mismatches } = await checkStockConsistency(this.prisma);
    return { ok: mismatches.length === 0, checked, mismatches };
  }
}
