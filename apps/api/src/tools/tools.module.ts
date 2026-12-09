import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AnalysisModule } from '../analysis/analysis.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { SettingsModule } from '../settings/settings.module';
import { AgentToolsService } from './agent-tools.service';

@Module({
  imports: [AnalysisModule, AiModule, IntegrationsModule, PurchaseOrdersModule, SettingsModule],
  providers: [AgentToolsService],
  exports: [AgentToolsService],
})
export class ToolsModule {}
