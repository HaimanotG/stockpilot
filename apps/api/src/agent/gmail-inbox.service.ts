import { Injectable, Logger } from '@nestjs/common';
import { appConfig, hasGoogleCredentials } from '../config/app-config';
import { gmailClient } from '../integrations/google-clients';
import { PrismaService } from '../prisma/prisma.service';
import { InboxSimulatorService } from './inbox-simulator.service';

/**
 * Gmail mailbox poller (SRS FR-33).
 *
 * It reads unread messages from known supplier addresses and feeds the exact
 * same ingest path as the webhook and the simulator. Classification, PO
 * matching, apply/queue/exception and deduplication all stay in
 * `InboxSimulatorService`; the poller only supplies the message fields.
 */

interface GmailPart {
  mimeType?: string | null;
  body?: { data?: string | null } | null;
  parts?: GmailPart[] | null;
}

interface GmailPayload {
  mimeType?: string | null;
  headers?: Array<{ name?: string | null; value?: string | null }> | null;
  body?: { data?: string | null } | null;
  parts?: GmailPart[] | null;
}

interface GmailMessage {
  id?: string | null;
  snippet?: string | null;
  internalDate?: string | null;
  payload?: GmailPayload | null;
}

export interface InboxPollResult {
  mode: 'real' | 'demo';
  query: string | null;
  scanned: number;
  ingested: number;
  duplicates: number;
  skipped: number;
  errors: Array<{ messageId: string; error: string }>;
  durationMs: number;
  message: string;
}

@Injectable()
export class GmailInboxService {
  private readonly logger = new Logger(GmailInboxService.name);
  private inFlight: Promise<InboxPollResult> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxSimulatorService,
  ) {}

  /** One poll at a time, so a cron tick and a manual run cannot double-ingest. */
  poll(): Promise<InboxPollResult> {
    if (!this.inFlight) {
      this.inFlight = this.runPoll().finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  private async runPoll(): Promise<InboxPollResult> {
    const startedAt = Date.now();

    if (appConfig.google.mode === 'demo' || !hasGoogleCredentials()) {
      return {
        mode: 'demo',
        query: null,
        scanned: 0,
        ingested: 0,
        duplicates: 0,
        skipped: 0,
        errors: [],
        durationMs: Date.now() - startedAt,
        message:
          'Gmail polling needs GOOGLE_MODE=real (or auto) plus OAuth credentials. The simulator and the webhook still work.',
      };
    }

    const gmail = gmailClient();
    const query = await this.buildQuery();
    const list = await gmail.users.messages.list({
      userId: 'me',
      q: query,
      maxResults: Math.max(1, Math.min(100, appConfig.inboxPoll.maxMessages)),
    });

    const ids = (list.data.messages ?? [])
      .map((message) => message.id)
      .filter((id): id is string => Boolean(id));

    const errors: Array<{ messageId: string; error: string }> = [];
    let ingested = 0;
    let duplicates = 0;
    let skipped = 0;

    for (const id of ids) {
      try {
        const full = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
        const parsed = parseMessage(full.data as GmailMessage);
        if (!parsed) {
          skipped += 1;
          continue;
        }

        const result = await this.inbox.ingest({
          fromEmail: parsed.fromEmail,
          subject: parsed.subject,
          body: parsed.body,
          externalId: id,
          receivedAt: parsed.receivedAt,
        });

        if ((result as { duplicate?: boolean }).duplicate) duplicates += 1;
        else ingested += 1;

        if (appConfig.inboxPoll.markRead) {
          await gmail.users.messages
            .modify({
              userId: 'me',
              id,
              requestBody: { removeLabelIds: ['UNREAD'] },
            })
            .catch((error: Error) =>
              this.logger.warn(`Could not mark Gmail message ${id} read: ${error.message}`),
            );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ messageId: id, error: message });
        this.logger.warn(`Gmail message ${id} could not be ingested: ${message}`);
      }
    }

    return {
      mode: 'real',
      query,
      scanned: ids.length,
      ingested,
      duplicates,
      skipped,
      errors,
      durationMs: Date.now() - startedAt,
      message:
        ids.length === 0
          ? 'No unread supplier mail matched the poll query.'
          : `Read ${ids.length} message(s): ${ingested} new, ${duplicates} duplicate.`,
    };
  }

  /**
   * Restrict the poll to known supplier addresses when possible, so unrelated
   * personal mail never enters the triage queue. `GMAIL_POLL_QUERY` overrides.
   */
  private async buildQuery(): Promise<string> {
    if (appConfig.inboxPoll.query) return appConfig.inboxPoll.query;

    const suppliers = await this.prisma.supplier.findMany({
      select: { email: true },
      where: { email: { not: '' } },
    });
    const emails = [
      ...new Set(
        suppliers
          .map((supplier) => supplier.email.trim())
          .filter((email) => email.includes('@')),
      ),
    ];
    if (emails.length === 0) return 'is:unread newer_than:2d';

    const senders = emails.map((email) => `from:${email}`).join(' OR ');
    return `is:unread newer_than:7d (${senders})`;
  }
}

function parseMessage(message: GmailMessage): {
  fromEmail: string;
  subject: string;
  body: string;
  receivedAt?: string;
} | null {
  const headers = message.payload?.headers ?? [];
  const from = header(headers, 'from');
  const subject = header(headers, 'subject') || '(no subject)';
  const date = header(headers, 'date');
  const fromEmail = extractEmail(from);
  if (!fromEmail) return null;

  const text =
    collectText(message.payload) ||
    stripHtml(collectHtml(message.payload)) ||
    (message.snippet ?? '').trim();

  if (!text) return null;

  const receivedAt =
    date && !Number.isNaN(new Date(date).getTime())
      ? new Date(date).toISOString()
      : message.internalDate && /^\d+$/.test(message.internalDate)
        ? new Date(Number(message.internalDate)).toISOString()
        : undefined;

  return { fromEmail, subject, body: text, receivedAt };
}

function header(
  headers: Array<{ name?: string | null; value?: string | null }>,
  name: string,
): string {
  const found = headers.find((entry) => entry.name?.toLowerCase() === name.toLowerCase());
  return (found?.value ?? '').trim();
}

function extractEmail(value: string): string {
  const angled = /<([^>]+)>/.exec(value);
  const candidate = (angled?.[1] ?? value).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) ? candidate : '';
}

function collectText(payload: GmailPayload | GmailPart | undefined | null): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decode(payload.body.data);
  }
  const parts = payload.parts ?? [];
  return parts
    .map((part) => collectText(part))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function collectHtml(payload: GmailPayload | GmailPart | undefined | null): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return decode(payload.body.data);
  }
  const parts = payload.parts ?? [];
  return parts
    .map((part) => collectHtml(part))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function decode(data: string): string {
  try {
    return Buffer.from(data, 'base64url').toString('utf8').trim();
  } catch {
    return '';
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
