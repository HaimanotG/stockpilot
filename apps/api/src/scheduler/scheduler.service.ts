import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AgentService } from '../agent/agent.service';
import { GmailInboxService } from '../agent/gmail-inbox.service';
import { appConfig } from '../config/app-config';
import { IntegrationsService } from '../integrations/integrations.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * In-process mirror of the Cloud Scheduler jobs. The HTTP endpoints in
 * SchedulerController are the production trigger; this keeps the demo
 * proactive without any GCP setup.
 */
@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    private readonly agent: AgentService,
    private readonly prisma: PrismaService,
    private readonly gmail: GmailInboxService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** Scheduled runs have no request user, so sign emails as the workspace owner. */
  private async owner(): Promise<{ name: string; company: string } | undefined> {
    const user = await this.prisma.user.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { name: true, company: true },
    });
    return user ?? undefined;
  }

  @Cron(process.env.SCHEDULER_CRON || '0 7 * * *', {
    name: 'daily-analysis',
    timeZone: process.env.SCHEDULER_TIMEZONE || 'Africa/Addis_Ababa',
  })
  async dailyAnalysis(): Promise<void> {
    if (!appConfig.scheduler.enabled) return;
    const existing = await this.prisma.agentRun.findFirst({
      where: {
        trigger: 'SCHEDULED',
        type: { in: ['DAILY_ANALYSIS', 'COMMAND'] },
        startedAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        status: { in: ['RUNNING', 'WAITING_APPROVAL'] },
      },
    });
    if (existing) {
      this.logger.log('Skipping scheduled analysis: a run is already in flight.');
      return;
    }
    this.logger.log('Starting scheduled daily inventory analysis.');
    await this.runDailyAnalysis();
  }

  /** Read the supplier mailbox every ten minutes and feed the triage queue. */
  @Cron(process.env.INBOX_POLL_CRON || '*/10 * * * *', {
    name: 'inbox-poll',
    timeZone: process.env.SCHEDULER_TIMEZONE || 'Africa/Addis_Ababa',
  })
  async inboxPoll(): Promise<void> {
    if (!appConfig.scheduler.enabled || !appConfig.inboxPoll.enabled) return;
    try {
      const result = await this.gmail.poll();
      if (result.ingested > 0 || result.errors.length > 0) {
        this.logger.log(
          `Gmail poll: ${result.message}${result.errors.length ? ` (${result.errors.length} error(s))` : ''}`,
        );
      }
    } catch (error) {
      this.logger.error('Gmail inbox poll failed', error as Error);
    }
  }

  /** Optional: push the database back to the spreadsheet (off unless enabled). */
  @Cron(process.env.SHEETS_EXPORT_CRON || '30 7 * * *', {
    name: 'sheets-export',
    timeZone: process.env.SCHEDULER_TIMEZONE || 'Africa/Addis_Ababa',
  })
  async sheetsExport(): Promise<void> {
    if (!appConfig.scheduler.enabled || !appConfig.sheetsExport.enabled) return;
    try {
      const result = await this.integrations.exportSheets();
      this.logger.log(`Sheets export: ${result.message}`);
    } catch (error) {
      this.logger.error('Scheduled sheets export failed', error as Error);
    }
  }

  @Cron('0 9 * * *', { name: 'supplier-followup', timeZone: process.env.SCHEDULER_TIMEZONE || 'Africa/Addis_Ababa' })
  async supplierFollowUp(): Promise<void> {
    if (!appConfig.scheduler.enabled) return;
    const pending = await this.prisma.approvalRequest.count({
      where: { status: 'PENDING', type: 'SUPPLIER_FOLLOWUP' },
    });
    if (pending > 0) return;

    const today = new Date().toISOString().slice(0, 10);
    const delayed = await this.prisma.purchaseOrder.count({
      where: {
        status: { in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] },
        expectedDelivery: { lt: new Date(`${today}T00:00:00.000Z`) },
      },
    });
    if (delayed === 0) return;

    await this.runSupplierFollowUp();
  }

  /** Shared entry point for the HTTP trigger and the in-process cron. */
  async runDailyAnalysis(): Promise<{ id: string; status: string }> {
    try {
      const run = await this.agent.executeAnalysis('SCHEDULED', undefined, await this.owner());
      return { id: run.id, status: run.status };
    } catch (error) {
      this.logger.error('Scheduled analysis failed', error as Error);
      throw error;
    }
  }

  async runSupplierFollowUp(): Promise<{ id: string; status: string }> {
    try {
      const run = await this.agent.executeFollowUps('SCHEDULED', undefined, await this.owner());
      return { id: run.id, status: run.status };
    } catch (error) {
      this.logger.error('Scheduled supplier follow-up failed', error as Error);
      throw error;
    }
  }

  async runInboxPoll() {
    return this.gmail.poll();
  }

  /** Shared entry point for the HTTP trigger and the in-process cron. */
  async runSheetsExport() {
    return this.integrations.exportSheets();
  }
}
