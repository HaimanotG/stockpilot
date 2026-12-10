import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { riskOf, round2 } from '@stockpilot/core';
import { AnalysisService } from '../analysis/analysis.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { PrismaService } from '../prisma/prisma.service';

const DEMO_CHAT = 'demo-owner';

interface SendResult {
  delivered: boolean;
  mode: 'real' | 'demo';
  reason?: string;
  text: string;
}

/**
 * Telegram channel (SRS §6.F, AC-9, AC-19).
 *
 * The same handler serves the webhook and the console simulator. With a bot
 * token it posts to the Bot API; without one it records the exact message the
 * bot would send, so the flow is demonstrable and testable offline.
 */
@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
    private readonly approvals: ApprovalsService,
  ) {}

  private get token(): string | undefined {
    return process.env.TELEGRAM_BOT_TOKEN?.trim() || undefined;
  }

  private get chatId(): string {
    return process.env.TELEGRAM_CHAT_ID?.trim() || DEMO_CHAT;
  }

  get mode(): 'real' | 'demo' {
    return this.token ? 'real' : 'demo';
  }

  async status() {
    const [inbound, outbound, pending] = await Promise.all([
      this.prisma.telegramMessage.count({ where: { direction: 'IN' } }),
      this.prisma.telegramMessage.count({ where: { direction: 'OUT' } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
    ]);
    return {
      configured: Boolean(this.token),
      mode: this.mode,
      chatId: this.chatId,
      pendingApprovals: pending,
      messages: { inbound, outbound },
      thread: await this.thread(),
    };
  }

  async thread() {
    const rows = await this.prisma.telegramMessage.findMany({
      orderBy: { createdAt: 'asc' },
      take: 60,
    });
    return rows.map((row) => ({
      id: row.id,
      direction: row.direction,
      chatId: row.chatId,
      text: row.text,
      kind: row.kind,
      createdAt: row.createdAt,
    }));
  }

  /** Public entry for the `send_telegram` tool. */
  sendMessage(text: string, kind = 'TEXT'): Promise<SendResult> {
    return this.send(text, kind, {});
  }

  async sendBrief(): Promise<SendResult> {
    const portfolio = await this.analysis.getPortfolio();
    const pending = await this.prisma.approvalRequest.findFirst({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { purchaseOrders: true, emails: true } } },
    });
    const s = portfolio.summary;
    const lines = [
      `Daily brief · ${portfolio.today}`,
      `${s.criticalCount} critical and ${s.highCount} high-risk SKUs.`,
      `Capital required ${s.capitalRequired}. Inventory ${round2(s.inventoryValue)}.`,
      pending
        ? `${pending._count.purchaseOrders} orders (${pending._count.emails} emails) waiting for approval.`
        : 'No approval is pending.',
      pending ? `Approve: /approve ${pending.id}` : 'Nothing to approve.',
      'Open in console: /approvals',
    ];
    return this.send(lines.join('\n'), 'BRIEF', {
      approvalId: pending?.id ?? null,
      critical: s.criticalCount,
      capitalRequired: s.capitalRequired,
    });
  }

  async alert(supplierName: string, days: number): Promise<SendResult> {
    const portfolio = await this.analysis.getPortfolio();
    const supplier = portfolio.analyses.filter(
      (analysis) => analysis.supplier.name.toLowerCase() === supplierName.toLowerCase(),
    );
    if (supplier.length === 0) {
      throw new BadRequestException(`Unknown supplier: ${supplierName}`);
    }
    const affected = supplier.filter((analysis) => analysis.onOrder > 0 || analysis.daysOfCover <= days + 7);
    const critical = affected.filter(
      (analysis) => riskOf(analysis.daysOfCover - days, analysis.leadTimeDays) === 'CRITICAL',
    );
    const text = [
      `Delay alert · ${supplierName} slips ${days} days`,
      `${affected.length} SKUs affected; ${critical.length} turn critical.`,
      critical.length > 0
        ? `First: ${critical
            .slice(0, 3)
            .map((analysis) => `${analysis.sku} cover ${round2(analysis.daysOfCover)}d`)
            .join(', ')}`
        : 'Cover stays above the reorder point.',
      'Open in console: /copilot',
    ].join('\n');
    return this.send(text, 'ALERT', {
      supplierName,
      days,
      affected: affected.length,
      critical: critical.length,
    });
  }

  /** Handle a text command exactly as the webhook would. */
  async inbound(text: string, chatId = this.chatId): Promise<SendResult> {
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new BadRequestException('Message text is required');

    await this.record('IN', trimmed, 'TEXT', chatId, {});

    const [command, ...rest] = trimmed.split(/\s+/);
    const argument = rest.join(' ').trim();

    if (command === '/start' || command === '/help') {
      return this.send(
        [
          'StockPilot is connected.',
          '/status — counts and risk',
          '/approvals — pending approvals',
          '/approve <id> — approve a batch',
          '/reject <id> [reason] — reject it',
          'Send a photo to file a delivery note.',
        ].join('\n'),
        'HELP',
        {},
        chatId,
      );
    }

    if (command === '/status') {
      const portfolio = await this.analysis.getPortfolio();
      const pending = await this.prisma.approvalRequest.count({ where: { status: 'PENDING' } });
      return this.send(
        `${portfolio.summary.criticalCount} critical · ${portfolio.summary.highCount} high · ${pending} approvals pending · capital ${portfolio.summary.capitalRequired}`,
        'STATUS',
        {},
        chatId,
      );
    }

    if (command === '/approvals') {
      const rows = await this.prisma.approvalRequest.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      if (rows.length === 0) return this.send('No approvals are pending.', 'APPROVALS', {}, chatId);
      return this.send(
        rows
          .map((row) => `${row.id}\n${row.title} — /approve ${row.id} · /reject ${row.id}`)
          .join('\n\n'),
        'APPROVALS',
        { ids: rows.map((row) => row.id) },
        chatId,
      );
    }

    if (command === '/approve') {
      if (!argument) throw new BadRequestException('Usage: /approve <approval id>');
      try {
        const result = await this.approvals.approve(argument, { name: 'Telegram owner' });
        return this.send(
          `Approved. ${result.receipts.length} line(s) processed; on-order and follow-ups updated.`,
          'APPROVED',
          { approvalId: argument },
          chatId,
        );
      } catch (error) {
        return this.send(
          `Approval not applied: ${(error as Error).message}`,
          'ERROR',
          { approvalId: argument },
          chatId,
        );
      }
    }

    if (command === '/reject') {
      if (!argument) throw new BadRequestException('Usage: /reject <approval id> [reason]');
      const [id, ...reason] = argument.split(/\s+/);
      try {
        await this.approvals.reject(id, reason.join(' ') || undefined, { name: 'Telegram owner' });
        return this.send('Rejected. Drafts are cancelled and nothing was sent.', 'REJECTED', { approvalId: id }, chatId);
      } catch (error) {
        return this.send(
          `Rejection not applied: ${(error as Error).message}`,
          'ERROR',
          { approvalId: id },
          chatId,
        );
      }
    }

    if (trimmed.toLowerCase().startsWith('what if') || trimmed.toLowerCase().startsWith('why ')) {
      return this.send(
        'The copilot answers that in the console: /copilot. The bot only carries approvals, the brief and alerts.',
        'HELP',
        {},
        chatId,
      );
    }

    return this.send('Unknown command. Send /help.', 'HELP', {}, chatId);
  }

  /** A photographed delivery note is accepted and filed for receiving. */
  async inboundPhoto(caption = 'Delivery note photo') {
    await this.record('IN', `[photo] ${caption}`, 'PHOTO', this.chatId, {});
    return this.send(
      'Delivery note received and filed. Open /receiving to enter the lines and run the three-way match.',
      'RECEIVED_DOCUMENT',
      { caption },
    );
  }

  /** The real Bot API webhook entry point. */
  async handleUpdate(update: unknown) {
    const payload = update as {
      update_id?: number;
      message?: { text?: string; photo?: unknown[]; chat?: { id?: number | string } };
      callback_query?: { id?: string; data?: string; message?: { chat?: { id?: number | string } } };
    };

    const chatId = String(
      payload.message?.chat?.id ?? payload.callback_query?.message?.chat?.id ?? this.chatId,
    );

    if (payload.callback_query?.data) {
      return this.inbound(payload.callback_query.data, chatId);
    }
    if (payload.message?.photo) {
      return this.inboundPhoto();
    }
    if (payload.message?.text) {
      return this.inbound(payload.message.text, chatId);
    }
    return { delivered: false, mode: this.mode, text: 'Unsupported update' };
  }

  // -------------------------------------------------------------------------

  private async send(
    text: string,
    kind: string,
    payload: Record<string, unknown>,
    chatId = this.chatId,
  ): Promise<SendResult> {
    await this.record('OUT', text, kind, chatId, payload);

    if (!this.token) {
      return { delivered: false, mode: 'demo', reason: 'TELEGRAM_BOT_TOKEN is not set; message recorded.', text };
    }

    try {
      const response = await fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      });
      if (!response.ok) {
        return { delivered: false, mode: 'real', reason: `Telegram API ${response.status}`, text };
      }
      return { delivered: true, mode: 'real', text };
    } catch (error) {
      this.logger.error('Telegram send failed', error as Error);
      return { delivered: false, mode: 'real', reason: (error as Error).message, text };
    }
  }

  private async record(
    direction: 'IN' | 'OUT',
    text: string,
    kind: string,
    chatId: string,
    payload: Record<string, unknown>,
  ) {
    await this.prisma.telegramMessage.create({
      data: { direction, text, kind, chatId, payload: payload as object },
    });
  }
}
