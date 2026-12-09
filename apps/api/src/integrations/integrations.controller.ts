import { Body, Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { parseOrThrow } from '../common/zod';
import { IntegrationsService } from './integrations.service';

const testEmailSchema = z.object({ to: z.string().email() });

@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  async status() {
    return {
      integrations: await this.integrations.getStatus(),
      modes: this.integrations.modes,
    };
  }

  @Get('google/auth-url')
  authUrl() {
    return { url: this.integrations.getGoogleAuthUrl() };
  }

  @Post('sheets/sync')
  sync() {
    return this.integrations.syncSheets();
  }

  @Post('test-email')
  testEmail(@Body() body: unknown) {
    const { to } = parseOrThrow(testEmailSchema, body, 'email');
    return this.integrations.sendTestEmail(to);
  }
}
