import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module';
import { ReceivingController } from './receiving.controller';
import { DocumentService } from './document.service';
import { ReceivingService } from './receiving.service';

@Module({
  imports: [AnalysisModule],
  controllers: [ReceivingController],
  providers: [ReceivingService, DocumentService],
})
export class ReceivingModule {}
