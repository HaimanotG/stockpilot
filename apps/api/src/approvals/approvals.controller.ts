import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../common/current-user.decorator';
import { parseOrThrow } from '../common/zod';
import { ApprovalsService } from './approvals.service';

const rejectSchema = z.object({
  note: z.string().max(500).optional(),
});

@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(@Query() query: Record<string, string | undefined>) {
    return this.approvals.list(query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.approvals.detail(id);
  }

  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.approvals.approve(id, { name: user.name });
  }

  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { note } = parseOrThrow(rejectSchema, body ?? {}, 'decision');
    return this.approvals.reject(id, note, { name: user.name });
  }
}
