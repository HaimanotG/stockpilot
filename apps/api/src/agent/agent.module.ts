import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AnalysisModule } from '../analysis/analysis.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ToolsModule } from '../tools/tools.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { GmailInboxService } from './gmail-inbox.service';
import { InboxSimulatorService } from './inbox-simulator.service';

@Module({
  imports: [AiModule, AnalysisModule, IntegrationsModule, ToolsModule],
  controllers: [AgentController],
  providers: [AgentService, InboxSimulatorService, GmailInboxService],
  exports: [AgentService, GmailInboxService],
})
export class AgentModule {}
