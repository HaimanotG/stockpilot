import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { parseOrThrow } from '../common/zod';
import { DocumentService } from './document.service';
import { ReceivingService } from './receiving.service';

const receiveSchema = z.object({
  lines: z
    .array(z.object({ sku: z.string().min(1), quantity: z.number().min(0) }))
    .optional(),
  invoice: z
    .object({
      number: z.string().max(80).optional(),
      total: z.number().min(0).optional(),
      lines: z.array(
        z.object({
          sku: z.string().min(1),
          quantity: z.number().min(0),
          unitPrice: z.number().min(0),
        }),
      ),
    })
    .optional(),
  confirm: z.boolean().optional(),
});

const resolveSchema = z.object({ note: z.string().min(3).max(500) });

@Controller('receiving')
export class ReceivingController {
  constructor(
    private readonly receiving: ReceivingService,
    private readonly documents: DocumentService,
  ) {}

  @Get('orders')
  openOrders() {
    return this.receiving.listOpenOrders();
  }

  @Get('orders/:id')
  workspace(@Param('id') id: string) {
    return this.receiving.workspace(id);
  }

  @Post('orders/:id/preview')
  preview(@Param('id') id: string, @Body() body: unknown) {
    return this.receiving.preview(id, parseOrThrow(receiveSchema, body, 'receipt'));
  }

  @Post('orders/:id/apply')
  apply(@Param('id') id: string, @Body() body: unknown) {
    return this.receiving.apply(id, parseOrThrow(receiveSchema, body, 'receipt'));
  }

  @Get('orders/:id/documents')
  listDocuments(@Param('id') id: string) {
    return this.documents.list(id);
  }

  @Post('orders/:id/documents')
  extractDocument(@Param('id') id: string, @Body() body: unknown) {
    return this.documents.extract(id, body);
  }

  @Post('documents/:id/apply')
  applyDocument(@Param('id') id: string, @Body() body: unknown) {
    return this.documents.apply(id, body);
  }

  @Get('exceptions')
  exceptions(@Query('status') status?: string) {
    return this.receiving.exceptions(status ?? 'OPEN');
  }

  @Post('exceptions/:id/resolve')
  resolve(@Param('id') id: string, @Body() body: unknown) {
    const { note } = parseOrThrow(resolveSchema, body, 'resolution');
    return this.receiving.resolve(id, note);
  }
}
