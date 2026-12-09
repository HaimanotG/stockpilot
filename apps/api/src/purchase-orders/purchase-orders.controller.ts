import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PurchaseOrdersService } from './purchase-orders.service';

@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly purchaseOrders: PurchaseOrdersService) {}

  @Get()
  list(@Query() query: Record<string, string | undefined>) {
    return this.purchaseOrders.list(query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.purchaseOrders.detail(id);
  }

  @Post(':id/receive')
  receive(@Param('id') id: string) {
    return this.purchaseOrders.receive(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.purchaseOrders.cancel(id);
  }
}
