import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module';
import { InventoryController } from './inventory.controller';

@Module({
  imports: [AnalysisModule],
  controllers: [InventoryController],
})
export class InventoryModule {}
