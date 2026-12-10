import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { PolicyController } from './policy.controller';
import { PolicyService } from './policy.service';

@Module({
  imports: [IntegrationsModule],
  controllers: [PolicyController],
  providers: [PolicyService],
})
export class PolicyModule {}
