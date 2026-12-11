import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SchedulerController } from './scheduler.controller';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [AgentModule, IntegrationsModule],
  controllers: [SchedulerController],
  providers: [SchedulerService],
})
export class SchedulerModule {}
