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

  /** Mirrors the Cloud Scheduler target that reads the supplier mailbox. */
  @Post('inbox-poll')
  async inboxPoll(@Headers('x-scheduler-token') token?: string) {
    this.assertToken(token);
    return this.scheduler.runInboxPoll();
  }

  /** Mirrors the Cloud Scheduler target that exports the database to Sheets. */
  @Post('sheets-export')
  async sheetsExport(@Headers('x-scheduler-token') token?: string) {
    this.assertToken(token);
    return this.scheduler.runSheetsExport();
  }

  @Get('config')
  config() {
    return {
      enabled: appConfig.scheduler.enabled,
      cron: appConfig.scheduler.cron,
      timezone: appConfig.scheduler.timezone,
      sheetsExport: appConfig.sheetsExport,
      jobs: [
        { name: 'daily-analysis', schedule: appConfig.scheduler.cron, endpoint: '/api/scheduler/daily-analysis' },
        { name: 'supplier-followup', schedule: '0 9 * * *', endpoint: '/api/scheduler/supplier-followup' },
        { name: 'inbox-poll', schedule: appConfig.inboxPoll.cron, endpoint: '/api/scheduler/inbox-poll' },
        {
          name: 'sheets-export',
          schedule: appConfig.sheetsExport.enabled ? appConfig.sheetsExport.cron : 'disabled',
          endpoint: '/api/scheduler/sheets-export',
        },
      ],
    };
  }
}
