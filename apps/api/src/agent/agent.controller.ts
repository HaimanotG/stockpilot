import { Body, Controller, Get, Param, Post, Query, Sse, type MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../common/current-user.decorator';
import { parseOrThrow } from '../common/zod';
import { AgentService } from './agent.service';

const commandSchema = z.object({
  text: z.string().min(3).max(500),
});

@Controller('agent')
export class AgentController {
  constructor(private readonly agent: AgentService) {}

  @Post('commands')
  command(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { text } = parseOrThrow(commandSchema, body, 'command');
    return this.agent.handleCommand(text, { name: user.name, company: user.company });
  }

  @Post('analyze')
  analyze(@CurrentUser() user: AuthUser) {
    return this.agent.executeAnalysis('MANUAL', undefined, { name: user.name, company: user.company });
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
