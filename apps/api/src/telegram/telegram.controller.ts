import { Body, Controller, ForbiddenException, Get, Headers, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/public.decorator';
import { parseOrThrow } from '../common/zod';
import { TelegramService } from './telegram.service';

const alertSchema = z.object({
  supplierName: z.string().min(2).max(120),
  days: z.number().int().min(1).max(60),
});

const inboundSchema = z.object({ text: z.string().min(1).max(1000) });
const photoSchema = z.object({ caption: z.string().max(200).optional() });

@Controller('telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Get('status')
  status() {
    return this.telegram.status();
  }

  @Post('brief')
  brief() {
    return this.telegram.sendBrief();
  }

  @Post('alert')
  alert(@Body() body: unknown) {
    const args = parseOrThrow(alertSchema, body, 'telegram alert');
    return this.telegram.alert(args.supplierName, args.days);
  }

  @Post('inbound')
  inbound(@Body() body: unknown) {
    const { text } = parseOrThrow(inboundSchema, body, 'telegram command');
    return this.telegram.inbound(text);
  }

  @Post('photo')
  photo(@Body() body: unknown) {
    const { caption } = parseOrThrow(photoSchema, body ?? {}, 'telegram photo');
    return this.telegram.inboundPhoto(caption);
  }

  @Public()
  @Post('webhook')
  webhook(
    @Body() body: unknown,
    @Headers('x-telegram-bot-api-secret-token') secret?: string,
  ) {
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (expected && secret !== expected) {
      throw new ForbiddenException('Invalid Telegram webhook secret');
    }
    return this.telegram.handleUpdate(body);
  }
}
