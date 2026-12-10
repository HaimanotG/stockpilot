import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

@Module({
  imports: [AnalysisModule, ApprovalsModule],
  controllers: [TelegramController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
