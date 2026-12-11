import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../common/current-user.decorator';
import { Public } from '../common/public.decorator';
import { parseOrThrow } from '../common/zod';
import { AgentService } from './agent.service';
import { GmailInboxService } from './gmail-inbox.service';
import { InboxSimulatorService } from './inbox-simulator.service';

const commandSchema = z.object({
  text: z.string().min(3).max(500),
});

const analyzeSchema = z.object({
  budget: z.number().min(0).optional(),
});

const copilotSchema = z.object({
  text: z.string().min(3).max(500),
});

const dismissSchema = z.object({ note: z.string().min(3).max(500) });

const ingestSchema = z.object({
  from: z.string().min(3).max(200),
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(20_000),
  messageId: z.string().max(200).optional(),
  receivedAt: z.string().datetime().optional(),
});

const simulateSchema = z.object({
  persona: z.enum([
    'CONFIRMATION',
    'PARTIAL',
    'DELAY',
    'PRICE_CHANGE',
    'OUT_OF_STOCK',
    'SUBSTITUTE',
    'QUESTION',
    'INJECTION',
  ]),
});

@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly inbox: InboxSimulatorService,
    private readonly gmail: GmailInboxService,
  ) {}

  @Post('commands')
  command(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { text } = parseOrThrow(commandSchema, body, 'command');
    return this.agent.handleCommand(text, { name: user.name, company: user.company });
  }

  @Post('copilot')
  copilot(@Body() body: unknown) {
    const { text } = parseOrThrow(copilotSchema, body, 'copilot question');
    return this.agent.runCopilot(text);
  }

  @Post('inbox/simulate')
  simulateInbox(@Body() body: unknown) {
    const { persona } = parseOrThrow(simulateSchema, body, 'inbound simulation');
    return this.inbox.simulate(persona);
  }

  /** Read the real Gmail mailbox now; the scheduler runs the same poll. */
  @Post('inbox/poll')
  pollInbox() {
    return this.gmail.poll();
  }

  /**
   * Gmail-shaped webhook. Public because Gmail cannot hold a session cookie;
   * set `INBOUND_WEBHOOK_SECRET` and send it as `x-inbound-secret` to lock it.
   */
  @Public()
  @Post('inbox/ingest')
  inboxIngest(@Body() body: unknown, @Headers('x-inbound-secret') secret?: string) {
    const expected = process.env.INBOUND_WEBHOOK_SECRET?.trim();
    if (expected && secret !== expected) {
      throw new ForbiddenException('Invalid inbound webhook secret');
    }
    const input = parseOrThrow(ingestSchema, body, 'inbound email');
    return this.inbox.ingest({
      fromEmail: input.from,
      subject: input.subject,
      body: input.body,
      externalId: input.messageId,
      receivedAt: input.receivedAt,
    });
  }

  @Get('inbox')
  inboxList(@Query('status') status?: string) {
    return this.inbox.list(status);
  }

  @Post('inbox/:id/apply')
  inboxApply(@Param('id') id: string) {
    return this.inbox.apply(id);
  }

  @Post('inbox/:id/dismiss')
  inboxDismiss(@Param('id') id: string, @Body() body: unknown) {
    const { note } = parseOrThrow(dismissSchema, body, 'dismissal');
    return this.inbox.dismiss(id, note);
  }

  @Post('analyze')
  analyze(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { budget } = parseOrThrow(analyzeSchema, body ?? {}, 'analysis');
    return this.agent.executeAnalysis(
      'MANUAL',
      undefined,
      { name: user.name, company: user.company },
      budget,
    );
  }

  @Post('follow-ups')
  followUps(@CurrentUser() user: AuthUser) {
    return this.agent.executeFollowUps('MANUAL', undefined, { name: user.name, company: user.company });
  }

  @Get('runs')
  runs(@Query() query: Record<string, string | undefined>) {
    return this.agent.listRuns(query);
  }

  @Get('runs/:id')
  run(@Param('id') id: string) {
    return this.agent.getRun(id);
  }

  @Sse('runs/:id/stream')
  stream(@Param('id') id: string, @Query('after') after?: string): Observable<MessageEvent> {
    return this.agent.streamRun(id, Number(after) || 0);
  }

  @Get('activity')
  activity(@Query('limit') limit?: string) {
    return this.agent.activity(Number(limit) || 20);
  }

  @Get('status')
  status() {
    return this.agent.getStatus();
  }
}
