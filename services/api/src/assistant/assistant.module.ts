import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AssistantController } from './assistant.controller';
import { AssistantApiService } from './assistant.service';

@Module({
  imports: [AiModule],
  controllers: [AssistantController],
  providers: [AssistantApiService],
})
export class AssistantModule {}
