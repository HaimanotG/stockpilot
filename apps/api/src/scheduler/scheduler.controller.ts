import { Controller, Get, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { appConfig } from '../config/app-config';
import { Public } from '../common/public.decorator';
import { SchedulerService } from './scheduler.service';

@Public()
@Controller('scheduler')
export class SchedulerController {
  constructor(private readonly scheduler: SchedulerService) {}

  private assertToken(token?: string) {
    if (!appConfig.scheduler.token || token !== appConfig.scheduler.token) {
      throw new UnauthorizedException('Invalid scheduler token');
    }
  }

  /** Mirrors the Cloud Scheduler HTTP target for the daily run. */
  @Post('daily-analysis')
  async dailyAnalysis(@Headers('x-scheduler-token') token?: string) {
    this.assertToken(token);
    return this.scheduler.runDailyAnalysis();
  }

  @Post('supplier-followup')
  async supplierFollowUp(@Headers('x-scheduler-token') token?: string) {
    this.assertToken(token);
    return this.scheduler.runSupplierFollowUp();
  }

  @Get('config')
  config() {
    return {
      enabled: appConfig.scheduler.enabled,
      cron: appConfig.scheduler.cron,
      timezone: appConfig.scheduler.timezone,
      jobs: [
        { name: 'daily-analysis', schedule: appConfig.scheduler.cron, endpoint: '/api/scheduler/daily-analysis' },
        { name: 'supplier-followup', schedule: '0 9 * * *', endpoint: '/api/scheduler/supplier-followup' },
      ],
    };
  }
}
