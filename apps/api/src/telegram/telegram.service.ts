import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { riskOf, round2 } from '@stockpilot/core';
import { z } from 'zod';
import { AnalysisService } from '../analysis/analysis.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { appConfig } from '../config/app-config';
import { PrismaService } from '../prisma/prisma.service';

const DEMO_CHAT = 'demo-owner';

/** The chat picked in the console overrides `TELEGRAM_CHAT_ID` (Setting table). */
export const TELEGRAM_CHAT_SETTING_KEY = 'telegram-chat';

const chatSettingSchema = z.object({ chatId: z.string().min(1) });

interface SendResult {
  delivered: boolean;
  mode: 'real' | 'demo';
  reason?: string;
  text: string;
}

type ChatSource = 'console' | 'env' | 'demo';

export interface TelegramChatOption {
  id: string;
  label: string;
  type: string;
  /** Where the chat was discovered: picked here, seen in the thread, or in getUpdates. */
  source: 'selected' | 'history' | 'updates';
  messages: number;
  current: boolean;
}

interface TelegramChat {
  id: number | string;
  type?: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramUpdate {
  update_id?: number;
  message?: { text?: string; photo?: unknown[]; chat?: TelegramChat };
  callback_query?: {
    id?: string;
    data?: string;
    message?: { message_id?: number; chat?: TelegramChat };
  };
}

type PollState = 'off' | 'polling' | 'webhook' | 'error';

function chatLabel(chat: TelegramChat): string {
  if (chat.title) return chat.title;
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ');
  if (name) return name;
  if (chat.username) return `@${chat.username}`;
  return String(chat.id);
}

/** Telegram parses HTML in messages, so dynamic text must not smuggle tags in. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * One sentence per line scans far better in a chat than one long paragraph.
 * Splitting needs a capital or digit after the break so decimals ("6985.86")
 * and SKU codes stay intact.
 */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const ANSWER_TITLES: Record<string, string> = {
  BUDGET: 'Budget check',
  DELAY: 'Delay simulation',
  SKU_WHY: 'SKU risk',
  PRICE_BREAK: 'Price break',
  SUPPLIER: 'Supplier scorecard',
  ANOMALY: 'Anomalies',
  OPEN_ORDERS: 'Open orders',
  PORTFOLIO: 'Portfolio',
};

/**
 * Telegram channel (SRS §6.F, AC-9, AC-19).
 *
 * The same handler serves the webhook and the console simulator. With a bot
 * token it posts to the Bot API; without one it records the exact message the
 * bot would send, so the flow is demonstrable and testable offline.
 *
 * The delivery chat resolves from the console selection first, then
 * `TELEGRAM_CHAT_ID`, then a demo id. Only chats on that allow-list may run
 * commands; every other update is recorded but never executed.
 */
@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);

  /** Chats that messaged the bot, learned from polling or the webhook. */
  private readonly discovered = new Map<string, TelegramChat>();

  private polling = false;
  private pollAbort: AbortController | null = null;
  private pollOffset = 0;
  private pollState: PollState = 'off';
  private pollError?: string;
  private lastUpdateAt?: Date;

  constructor(
    private readonly prisma: PrismaService,
    private readonly analysis: AnalysisService,
    private readonly approvals: ApprovalsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    if (this.token) void this.startPolling();
  }

  onModuleDestroy(): void {
    this.stopPolling();
  }

  private get token(): string | undefined {
    return process.env.TELEGRAM_BOT_TOKEN?.trim() || undefined;
  }

  private get envChatId(): string | undefined {
    return process.env.TELEGRAM_CHAT_ID?.trim() || undefined;
  }

  /** The chat picked in the console, if any. */
  async storedChatId(): Promise<string | undefined> {
    const row = await this.prisma.setting.findUnique({ where: { key: TELEGRAM_CHAT_SETTING_KEY } });
    const parsed = chatSettingSchema.safeParse(row?.value);
    return parsed.success ? parsed.data.chatId : undefined;
  }

  /** The chat the bot talks to, without the demo fallback. */
  private async configuredChatId(): Promise<string | undefined> {
    return (await this.storedChatId()) ?? this.envChatId;
  }

  private async resolveChatId(): Promise<string> {
    return (await this.configuredChatId()) ?? DEMO_CHAT;
  }

  private async chatSource(): Promise<ChatSource> {
    if (await this.storedChatId()) return 'console';
    return this.envChatId ? 'env' : 'demo';
  }

  async mode(): Promise<'real' | 'demo'> {
    return this.token && (await this.configuredChatId()) ? 'real' : 'demo';
  }

  async status() {
    const [inbound, outbound, pending, chatId, source] = await Promise.all([
      this.prisma.telegramMessage.count({ where: { direction: 'IN' } }),
      this.prisma.telegramMessage.count({ where: { direction: 'OUT' } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.resolveChatId(),
      this.chatSource(),
    ]);
    return {
      configured: Boolean(this.token && source !== 'demo'),
      tokenSet: Boolean(this.token),
      mode: this.token && source !== 'demo' ? ('real' as const) : ('demo' as const),
      chatId,
      chatSource: source,
      pendingApprovals: pending,
      messages: { inbound, outbound },
      polling: this.pollingStatus(),
      thread: await this.thread(),
    };
  }

  /** How inbound Telegram updates reach the API right now. */
  pollingStatus() {
    return {
      enabled: Boolean(this.token),
      active: this.polling && this.pollState === 'polling',
      state: this.pollState,
      lastError: this.pollError,
      lastUpdateAt: this.lastUpdateAt,
    };
  }

  async thread() {
    // Newest 60, returned oldest-first for display. Taking the *first* 60
    // would freeze the console once the conversation outgrew the window.
    const rows = await this.prisma.telegramMessage.findMany({
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return rows.reverse().map((row) => ({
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

  /**
   * Chats the owner can pick: everyone seen in the thread, plus chats that
   * messaged the bot (getUpdates works only while no webhook is registered).
   */
  async chats(): Promise<{
    current: string;
    source: ChatSource;
    webhook: string | null;
    warnings: string[];
    items: TelegramChatOption[];
  }> {
    const stored = await this.storedChatId();
    const current = stored ?? this.envChatId ?? DEMO_CHAT;
    const source: ChatSource = stored ? 'console' : this.envChatId ? 'env' : 'demo';

    const grouped = await this.prisma.telegramMessage.groupBy({
      by: ['chatId'],
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: 25,
    });

    const items = new Map<string, TelegramChatOption>();
    for (const row of grouped) {
      items.set(row.chatId, {
        id: row.chatId,
        label: row.chatId,
        type: 'unknown',
        source: 'history',
        messages: row._count._all,
        current: row.chatId === current,
      });
    }
    if (!items.has(current)) {
      items.set(current, {
        id: current,
        label: current,
        type: 'unknown',
        source: 'selected',
        messages: 0,
        current: true,
      });
    }

    const warnings: string[] = [];
    let webhook: string | null = null;

    if (!this.token) {
      warnings.push('TELEGRAM_BOT_TOKEN is not set, so only recorded chats are listed.');
    } else {
      try {
        const info = await this.api<{ url?: string }>('getWebhookInfo');
        webhook = info.url?.trim() || null;
        if (webhook) {
          warnings.push(
            'A webhook is registered, so inbound commands are handled there and long-polling stays paused.',
          );
        } else if (this.pollState === 'error') {
          warnings.push(`Long-polling is recovering: ${this.pollError ?? 'Telegram API error'}`);
        }
      } catch (error) {
        warnings.push(`Telegram API: ${(error as Error).message}`);
      }
    }

    // Chats the poller or the webhook has seen. The offset is owned by the
    // poller, so calling getUpdates here would steal and drop their updates.
    for (const chat of this.discovered.values()) {
      const id = String(chat.id);
      const existing = items.get(id);
      items.set(id, {
        id,
        label: chatLabel(chat),
        type: chat.type ?? 'unknown',
        source: existing && existing.source !== 'history' ? existing.source : 'updates',
        messages: existing?.messages ?? 0,
        current: id === current,
      });
    }

    // getUpdates carries no title for private chats, so ask getChat for the ids
    // we only know from the thread. Capped and best-effort; a failure keeps the id.
    const untitled = [...items.values()].filter((item) => this.token && item.label === item.id).slice(0, 10);
    await Promise.allSettled(
      untitled.map(async (item) => {
        try {
          const chat = await this.api<TelegramChat>('getChat', { chat_id: item.id });
          item.label = chatLabel(chat);
          item.type = chat.type ?? item.type;
        } catch {
          // Keep the raw id; the chat may have never messaged this bot.
        }
      }),
    );

    const rank = { selected: 0, updates: 1, history: 2 } as const;
    return {
      current,
      source,
      webhook,
      warnings,
      items: [...items.values()].sort(
        (a, b) =>
          Number(b.current) - Number(a.current) ||
          rank[a.source] - rank[b.source] ||
          b.messages - a.messages,
      ),
    };
  }

  /** Persist the console selection. With a token the chat is verified first. */
  async setChat(chatId: string) {
    if (this.token) {
      try {
        await this.api<TelegramChat>('getChat', { chat_id: chatId });
      } catch (error) {
        throw new BadRequestException(`Telegram rejected ${chatId}: ${(error as Error).message}`);
      }
    }
    await this.prisma.setting.upsert({
      where: { key: TELEGRAM_CHAT_SETTING_KEY },
      create: { key: TELEGRAM_CHAT_SETTING_KEY, value: { chatId } },
      update: { value: { chatId } },
    });
    return { saved: true, chatId, mode: await this.mode(), source: 'console' as const };
  }

  /** Drop the console selection so `TELEGRAM_CHAT_ID` (or demo) applies again. */
  async clearChat() {
    await this.prisma.setting.deleteMany({ where: { key: TELEGRAM_CHAT_SETTING_KEY } });
    return {
      cleared: true,
      chatId: await this.resolveChatId(),
      mode: await this.mode(),
      source: await this.chatSource(),
    };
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
      `<b>Daily brief · ${escapeHtml(portfolio.today)}</b>`,
      `• ${s.criticalCount} critical and ${s.highCount} high-risk SKUs.`,
      `• Capital required ${s.capitalRequired}. Inventory ${round2(s.inventoryValue)}.`,
      pending
        ? `• ${pending._count.purchaseOrders} orders (${pending._count.emails} emails) waiting for approval.`
        : '• No approval is pending.',
      pending ? `Approve: /approve ${pending.id}` : 'Nothing to approve.',
      'Open in console: /approvals',
    ];
    return this.send(
      lines.join('\n'),
      'BRIEF',
      {
        approvalId: pending?.id ?? null,
        critical: s.criticalCount,
        capitalRequired: s.capitalRequired,
      },
      undefined,
      {
        html: true,
        replyMarkup: pending ? this.approvalKeyboard(pending.id) : undefined,
      },
    );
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
      `<b>Delay alert · ${escapeHtml(supplierName)} slips ${days} days</b>`,
      `• ${affected.length} SKUs affected; ${critical.length} turn critical.`,
      critical.length > 0
        ? `• First: ${critical
            .slice(0, 3)
            .map((analysis) => `${analysis.sku} cover ${round2(analysis.daysOfCover)}d`)
            .join(', ')}`
        : '• Cover stays above the reorder point.',
      'Open in console: /copilot',
    ].join('\n');
    return this.send(
      text,
      'ALERT',
      {
        supplierName,
        days,
        affected: affected.length,
        critical: critical.length,
      },
      undefined,
      { html: true },
    );
  }

  /** Handle a text command exactly as the webhook would. */
  async inbound(text: string, chatId?: string): Promise<SendResult> {
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new BadRequestException('Message text is required');

    const target = chatId ?? (await this.resolveChatId());
    await this.record('IN', trimmed, 'TEXT', target, {});

    const [command, ...rest] = trimmed.split(/\s+/);
    const argument = rest.join(' ').trim();

    // Anything that is not a slash command is a question for the copilot:
    // "why is SKU-102 critical?", "what if Polar slips 5 days?", "cash is 400k".
    if (!command.startsWith('/')) {
      return this.answerQuestion(trimmed, target);
    }

    if (command === '/start' || command === '/help') {
      return this.send(
        [
          'StockPilot is connected.',
          'Ask in plain language, or use a command:',
          '/status — counts and risk',
          '/approvals — pending approvals',
          '/approve <id> — approve a batch',
          '/reject <id> [reason] — reject it',
          'Send a photo to file a delivery note.',
          'Questions like “why is SKU-102 critical?” get a cited answer.',
          'Briefs carry Approve / Reject / Open console buttons.',
        ].join('\n'),
        'HELP',
        {},
        target,
      );
    }

    if (command === '/status') {
      const portfolio = await this.analysis.getPortfolio();
      const pending = await this.prisma.approvalRequest.count({ where: { status: 'PENDING' } });
      return this.send(
        [
          '<b>Status</b>',
          `• ${portfolio.summary.criticalCount} critical · ${portfolio.summary.highCount} high`,
          `• ${pending} approval(s) pending`,
          `• Capital required ${portfolio.summary.capitalRequired}`,
        ].join('\n'),
        'STATUS',
        {},
        target,
        { html: true },
      );
    }

    if (command === '/approvals') {
      const rows = await this.prisma.approvalRequest.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      if (rows.length === 0) return this.send('No approvals are pending.', 'APPROVALS', {}, target);
      return this.send(
        [
          `<b>${rows.length} approval(s) pending</b>`,
          '',
          ...rows.map(
            (row) =>
              `• <b>${escapeHtml(row.title)}</b>\n  <code>${escapeHtml(row.id)}</code> — /approve ${escapeHtml(row.id)} · /reject ${escapeHtml(row.id)}`,
          ),
        ].join('\n'),
        'APPROVALS',
        { ids: rows.map((row) => row.id) },
        target,
        { html: true },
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
          target,
        );
      } catch (error) {
        return this.send(
          `Approval not applied: ${(error as Error).message}`,
          'ERROR',
          { approvalId: argument },
          target,
        );
      }
    }

    if (command === '/reject') {
      if (!argument) throw new BadRequestException('Usage: /reject <approval id> [reason]');
      const [id, ...reason] = argument.split(/\s+/);
      try {
        await this.approvals.reject(id, reason.join(' ') || undefined, { name: 'Telegram owner' });
        return this.send('Rejected. Drafts are cancelled and nothing was sent.', 'REJECTED', { approvalId: id }, target);
      } catch (error) {
        return this.send(
          `Rejection not applied: ${(error as Error).message}`,
          'ERROR',
          { approvalId: id },
          target,
        );
      }
    }

    return this.send('Unknown command. Send /help.', 'HELP', {}, target);
  }

  /**
   * Free text goes to the read-only copilot, the same grounded runner the
   * console uses. It only calls read tools, so nothing is sent or approved
   * from a chat message; the reply carries the citations that backed it.
   */
  private async answerQuestion(question: string, target: string): Promise<SendResult> {
    if (this.token) {
      void this.api('sendChatAction', { chat_id: target, action: 'typing' }).catch(() => undefined);
    }
    try {
      // Loaded lazily: agent.service -> agent-tools.service -> telegram.service
      // is a file-level cycle, and a static import leaves this token undefined
      // at runtime when the tools module is evaluated first.
      const { AgentService } = await import('../agent/agent.service');
      const agent = this.moduleRef.get(AgentService, { strict: false });
      const result = await agent.runCopilot(question);
      const [headline, ...rest] = splitSentences(result.answer);
      const lines = [`<b>${escapeHtml(ANSWER_TITLES[result.intent] ?? 'Copilot')}</b>`];
      if (headline) lines.push(escapeHtml(headline));
      if (rest.length > 0) lines.push(...rest.map((sentence) => `• ${escapeHtml(sentence)}`));
      lines.push(
        '',
        `<i>${result.verified ? 'Verified' : 'Not fully verified'} · ${result.citations.length} tool result(s) · /copilot for the trace</i>`,
      );
      return this.send(
        lines.join('\n'),
        'ANSWER',
        {
          intent: result.intent,
          verified: result.verified,
          citations: result.citations.length,
          runId: result.run.id,
        },
        target,
        { html: true },
      );
    } catch (error) {
      return this.send(
        `I could not answer that: ${(error as Error).message}\nSend /help for commands, or open /copilot.`,
        'ERROR',
        { question },
        target,
      );
    }
  }

  /** A photographed delivery note is accepted and filed for receiving. */
  async inboundPhoto(caption = 'Delivery note photo', chatId?: string) {
    const target = chatId ?? (await this.resolveChatId());
    await this.record('IN', `[photo] ${caption}`, 'PHOTO', target, {});
    return this.send(
      'Delivery note received and filed. Open /receiving to enter the lines and run the three-way match.',
      'RECEIVED_DOCUMENT',
      { caption },
      target,
    );
  }

  private approvalKeyboard(approvalId: string): Record<string, unknown> {
    return {
      inline_keyboard: [
        [
          { text: 'Approve', callback_data: `act:approve:${approvalId}` },
          { text: 'Reject', callback_data: `act:reject:${approvalId}` },
        ],
        [{ text: 'Open console', url: `${appConfig.webUrl}/approvals/${approvalId}` }],
      ],
    };
  }

  /**
   * Inline buttons carry `act:<action>:<approvalId>` in callback_data. Approve
   * opens a confirmation card, and only its Confirm button executes the batch,
   * so a stray tap can never move stock or send supplier mail.
   */
  private async handleCallback(
    query: NonNullable<TelegramUpdate['callback_query']>,
    chatId: string,
  ): Promise<SendResult> {
    const data = query.data ?? '';
    await this.record('IN', data, 'CALLBACK', chatId, { callbackId: query.id });

    const [scope, action, approvalId] = data.split(':');
    if (scope !== 'act' || !approvalId) {
      await this.answerCallback(query.id, 'Unknown action');
      return this.send('That button is out of date. Send /approvals.', 'HELP', {}, chatId);
    }

    if (action === 'approve') {
      const row = await this.prisma.approvalRequest.findUnique({
        where: { id: approvalId },
        include: { _count: { select: { purchaseOrders: true, emails: true } } },
      });
      if (!row) {
        await this.answerCallback(query.id, 'Approval not found');
        return this.send('That approval no longer exists. Send /approvals.', 'ERROR', { approvalId }, chatId);
      }
      if (row.status !== 'PENDING') {
        await this.answerCallback(query.id, `Already ${row.status.toLowerCase()}`);
        return this.send(
          `That batch is already ${row.status.toLowerCase()}. Nothing changed.`,
          'HELP',
          { approvalId },
          chatId,
        );
      }
      await this.answerCallback(query.id, 'Confirm below');
      const confirmation = await this.send(
        [
          '<b>Approve this batch?</b>',
          escapeHtml(row.title),
          `• ${row._count.purchaseOrders} purchase order(s) · ${row._count.emails} email(s)`,
          'Confirming executes it; nothing is sent before that.',
        ].join('\n'),
        'APPROVAL_CONFIRM',
        { approvalId },
        chatId,
        {
          html: true,
          replyMarkup: {
            inline_keyboard: [
              [
                { text: 'Confirm approval', callback_data: `act:confirm:${approvalId}` },
                { text: 'Cancel', callback_data: `act:cancel:${approvalId}` },
              ],
            ],
          },
        },
      );
      // The brief's buttons are spent once the confirmation card exists.
      await this.clearKeyboard(chatId, query.message?.message_id);
      return confirmation;
    }

    if (action === 'confirm') {
      try {
        const result = await this.approvals.approve(approvalId, { name: 'Telegram owner' });
        const text = `<b>Approved</b>\n${result.receipts.length} line(s) processed; on-order and follow-ups updated.`;
        return this.finishCallback(query, chatId, text, 'APPROVED', { approvalId });
      } catch (error) {
        const text = `<b>Approval not applied</b>\n${escapeHtml((error as Error).message)}`;
        return this.finishCallback(query, chatId, text, 'ERROR', { approvalId });
      }
    }

    if (action === 'cancel') {
      return this.finishCallback(query, chatId, '<b>Cancelled</b>\nNothing changed.', 'HELP', { approvalId });
    }

    if (action === 'reject') {
      try {
        await this.approvals.reject(approvalId, undefined, { name: 'Telegram owner' });
        await this.answerCallback(query.id, 'Rejected');
        const sent = await this.send(
          '<b>Rejected</b>\nDrafts are cancelled and nothing was sent.',
          'REJECTED',
          { approvalId },
          chatId,
          { html: true },
        );
        await this.clearKeyboard(chatId, query.message?.message_id);
        return sent;
      } catch (error) {
        await this.answerCallback(query.id, 'Rejection failed');
        const sent = await this.send(
          `<b>Rejection not applied</b>\n${escapeHtml((error as Error).message)}`,
          'ERROR',
          { approvalId },
          chatId,
          { html: true },
        );
        await this.clearKeyboard(chatId, query.message?.message_id);
        return sent;
      }
    }

    await this.answerCallback(query.id, 'Unknown action');
    return this.send('That button is out of date. Send /approvals.', 'HELP', { approvalId }, chatId);
  }

  /** Stop the button spinner and replace the confirmation card with the outcome. */
  private async finishCallback(
    query: NonNullable<TelegramUpdate['callback_query']>,
    chatId: string,
    text: string,
    kind: string,
    payload: Record<string, unknown>,
  ): Promise<SendResult> {
    const headline = text.replace(/<[^>]+>/g, '').split('\n')[0] ?? 'Done';
    await this.answerCallback(query.id, headline.slice(0, 180));
    await this.record('OUT', text, kind, chatId, payload);

    const messageId = query.message?.message_id;
    if (!this.token || !messageId) {
      return { delivered: Boolean(this.token), mode: await this.mode(), text };
    }
    try {
      await this.api('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        disable_web_page_preview: true,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
      return { delivered: true, mode: 'real', text };
    } catch (error) {
      this.logger.warn(`Could not edit callback message: ${(error as Error).message}`);
      return { delivered: false, mode: 'real', reason: (error as Error).message, text };
    }
  }

  private async answerCallback(callbackQueryId: string | undefined, text: string): Promise<void> {
    if (!callbackQueryId || !this.token) return;
    await this.api('answerCallbackQuery', { callback_query_id: callbackQueryId, text }).catch(
      (error: Error) => this.logger.warn(`answerCallbackQuery failed: ${error.message}`),
    );
  }

  private async clearKeyboard(chatId: string, messageId: number | undefined): Promise<void> {
    if (!this.token || !messageId) return;
    await this.api('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    }).catch((error: Error) => this.logger.warn(`Could not clear keyboard: ${error.message}`));
  }

  /** The real Bot API entry point, shared by the webhook and the poller. */
  async handleUpdate(update: unknown) {
    const payload = update as TelegramUpdate;
    const chat = payload.message?.chat ?? payload.callback_query?.message?.chat;
    if (chat?.id !== undefined) this.noteChat(chat);

    const chatId = String(chat?.id ?? this.envChatId ?? DEMO_CHAT);
    const text = payload.callback_query?.data ?? payload.message?.text;
    const configured = await this.configuredChatId();

    // Anyone can find a public bot, so a chat that is not the selected one must
    // never reach /approve. Record it so it shows up in the console picker.
    if (!configured || configured !== chatId) {
      await this.record('IN', text ?? '[update]', 'UNAUTHORIZED', chatId, {});
      return {
        delivered: false,
        mode: await this.mode(),
        reason: configured
          ? 'Chat is not the selected Telegram chat; command ignored.'
          : 'No Telegram chat is selected. Pick one in the console under Config.',
        text: '',
      };
    }

    if (payload.callback_query?.data) {
      return this.handleCallback(payload.callback_query, chatId);
    }
    if (payload.message?.photo) {
      return this.inboundPhoto(undefined, chatId);
    }
    if (payload.message?.text) {
      return this.inbound(payload.message.text, chatId);
    }
    return { delivered: false, mode: await this.mode(), text: 'Unsupported update' };
  }

  /**
   * Long-poll `getUpdates` when no webhook is registered. A local API has no
   * public URL, so without this the bot can send but never receive commands.
   * The poller owns the offset; `chats()` only reads the cache it fills.
   */
  private async startPolling(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    this.pollAbort = new AbortController();
    this.logger.log('Telegram long-polling started (no webhook registered).');

    while (this.polling && this.token) {
      try {
        // Check for a webhook while not actively polling: Telegram refuses
        // getUpdates with 409 when one is registered.
        if (this.pollState !== 'polling') {
          const info = await this.api<{ url?: string }>('getWebhookInfo');
          if (info.url?.trim()) {
            this.pollState = 'webhook';
            this.pollError = undefined;
            await this.wait(60_000);
            continue;
          }
        }

        const updates = await this.api<TelegramUpdate[]>(
          'getUpdates',
          {
            offset: this.pollOffset > 0 ? this.pollOffset : undefined,
            limit: 100,
            timeout: 30,
            allowed_updates: ['message', 'callback_query'],
          },
          { timeoutMs: 40_000 },
        );

        this.pollState = 'polling';
        this.pollError = undefined;
        for (const update of updates) {
          if (typeof update.update_id === 'number') {
            this.pollOffset = Math.max(this.pollOffset, update.update_id + 1);
          }
          this.lastUpdateAt = new Date();
          try {
            await this.handleUpdate(update);
          } catch (error) {
            this.logger.error('Telegram update failed', error as Error);
          }
        }
      } catch (error) {
        if (!this.polling) break;
        const message = (error as Error).message;
        this.pollState = 'error';
        this.pollError = message;
        // 409 means a webhook (or another poller) owns the updates. The next
        // pass checks getWebhookInfo, so do not hammer the API.
        this.logger.warn(`Telegram polling error: ${message}`);
        await this.wait(message.includes('409') ? 60_000 : 5_000);
      }
    }

    this.pollState = 'off';
    this.polling = false;
  }

  private stopPolling(): void {
    if (!this.polling) return;
    this.polling = false;
    this.pollAbort?.abort();
    this.pollAbort = null;
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const signal = this.pollAbort?.signal;
      if (signal?.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  private noteChat(chat: TelegramChat): void {
    this.discovered.set(String(chat.id), chat);
  }

  // -------------------------------------------------------------------------

  private async api<T>(
    method: string,
    payload?: Record<string, unknown>,
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    if (!this.token) throw new Error('TELEGRAM_BOT_TOKEN is not set');
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 5000);
    const signal = this.pollAbort ? AbortSignal.any([timeout, this.pollAbort.signal]) : timeout;
    const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      signal,
    });
    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; result?: T; description?: string }
      | null;
    if (!response.ok || !body?.ok) {
      throw new Error(body?.description ?? `Telegram API ${response.status}`);
    }
    return body.result as T;
  }

  private async send(
    text: string,
    kind: string,
    payload: Record<string, unknown>,
    chatId?: string,
    options: { html?: boolean; replyMarkup?: Record<string, unknown> } = {},
  ): Promise<SendResult> {
    const configured = await this.configuredChatId();
    const target = chatId ?? configured ?? DEMO_CHAT;
    await this.record('OUT', text, kind, target, payload);

    if (!this.token) {
      return { delivered: false, mode: 'demo', reason: 'TELEGRAM_BOT_TOKEN is not set; message recorded.', text };
    }
    if (!configured) {
      return {
        delivered: false,
        mode: 'demo',
        reason: 'No Telegram chat is selected; message recorded. Pick one in the console under Config.',
        text,
      };
    }

    try {
      await this.api('sendMessage', {
        chat_id: target,
        text,
        disable_web_page_preview: true,
        ...(options.html ? { parse_mode: 'HTML' } : {}),
        ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
      });
      return { delivered: true, mode: 'real', text };
    } catch (error) {
      // A stray placeholder such as `<id>` must not swallow the whole message.
      if (options.html) {
        try {
          await this.api('sendMessage', {
            chat_id: target,
            text,
            disable_web_page_preview: true,
            ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
          });
          return { delivered: true, mode: 'real', text };
        } catch {
          // Fall through to the original error below.
        }
      }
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
