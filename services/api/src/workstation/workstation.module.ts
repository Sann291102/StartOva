import { Module } from '@nestjs/common';
import { WorkstationController } from './workstation.controller';
import { WorkstationService } from './workstation.service';

/** Read-only customer projection for the StartOva Intelligence screen. */
@Module({
  controllers: [WorkstationController],
  providers: [WorkstationService],
})
export class WorkstationModule {}
