import { Body, Controller, Get, Put } from '@nestjs/common';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('policy')
  async getPolicy() {
    return { policy: await this.settings.getPolicy() };
  }

  @Put('policy')
  async updatePolicy(@Body() body: unknown) {
    return { policy: await this.settings.updatePolicy(body) };
  }
}
