import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAccessGuard } from './admin-access.guard';
import { NotebookService } from '../notebook/notebook.service';
import { QualityAnalyticsService } from '../notebook/quality-analytics.service';
import { SECURITY } from '../swagger/swagger.setup';
import { NoReason, Right } from './operator/operator-rights';

@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Right('agents')
@Controller('admin/notebook')
@UseGuards(AdminAccessGuard)
export class AdminNotebookController {
  constructor(private readonly notebook: NotebookService) {}

  @Get('today')
  today() {
    return this.notebook.today();
  }

  @Get('briefs')
  briefs(@Query('limit') limit?: string) {
    return this.notebook.listBriefs(limit ? Number(limit) : undefined);
  }

  @Get('briefs/:date')
  brief(@Param('date') date: string) {
    return this.notebook.getBrief(date);
  }

  @Get('entries')
  entries(
    @Query('sessionDate') sessionDate?: string,
    @Query('symbol') symbol?: string,
    @Query('agentId') agentId?: string,
    @Query('entryKind') entryKind?: string,
    @Query('limit') limit?: string,
  ) {
    return this.notebook.listEntries({
      sessionDate,
      symbol,
      agentId,
      entryKind,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('memories')
  memories(@Query('symbol') symbol?: string, @Query('limit') limit?: string) {
    return this.notebook.queryRelevantMemories({ symbol, limit: limit ? Number(limit) : undefined });
  }

  @NoReason()
  @Post('refresh')
  refresh(@Query('date') date?: string) {
    return this.notebook.buildDailyBrief(date);
  }

  @NoReason()
  @Post('reconcile')
  reconcile(@Query('date') date?: string) {
    return this.notebook.reconcilePostHocOutcomes(date);
  }
}

@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Right('agents')
@Controller('admin/intelligence')
@UseGuards(AdminAccessGuard)
export class AdminQualityController {
  constructor(private readonly quality: QualityAnalyticsService) {}

  @Get('quality')
  report(@Query('days') days?: string) {
    return this.quality.report(days ? Number(days) : 30);
  }
}
