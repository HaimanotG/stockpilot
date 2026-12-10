import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { PolicyService } from './policy.service';

@Controller('policy')
export class PolicyController {
  constructor(private readonly policy: PolicyService) {}

  @Get()
  overview() {
    return this.policy.overview();
  }

  @Put()
  update(@Body() body: unknown) {
    return this.policy.update(body);
  }

  @Post('orders/:id/send')
  send(@Param('id') id: string) {
    return this.policy.send(id);
  }

  @Post('orders/:id/release')
  release(@Param('id') id: string) {
    return this.policy.release(id);
  }

  @Post('orders/:id/cancel')
  cancel(@Param('id') id: string) {
    return this.policy.cancel(id);
  }
}
