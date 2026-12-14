import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotebookService } from './notebook.service';
import { QualityAnalyticsService } from './quality-analytics.service';

@Module({
  imports: [PrismaModule],
  providers: [NotebookService, QualityAnalyticsService],
  exports: [NotebookService, QualityAnalyticsService],
})
export class NotebookModule {}
