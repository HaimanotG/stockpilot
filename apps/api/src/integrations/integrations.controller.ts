import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { appConfig } from '../config/app-config';
import { Public } from '../common/public.decorator';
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

  /**
   * OAuth redirect target. Public because the browser arrives from Google with
   * no session cookie; success/failure is reported to the settings page.
   */
  @Public()
  @Get('google/callback')
  async googleCallback(
    @Query('code') code: string | undefined,
    @Query('error') error: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const destination = (result: 'connected' | 'error') =>
      `${appConfig.webUrl}/settings?google=${result}`;

    if (error || !code) {
      response.redirect(destination('error'));
      return;
    }

    try {
      await this.integrations.completeGoogleConnect(code);
      response.redirect(destination('connected'));
    } catch {
      response.redirect(destination('error'));
    }
  }

  @Post('sheets/sync')
  sync() {
    return this.integrations.syncSheets();
  }

  /** Push the current database snapshot back to the spreadsheet. */
  @Post('sheets/export')
  export() {
    return this.integrations.exportSheets();
  }

  @Post('test-email')
  testEmail(@Body() body: unknown) {
    const { to } = parseOrThrow(testEmailSchema, body, 'email');
    return this.integrations.sendTestEmail(to);
  }
}
