import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAccessGuard } from './admin-access.guard';
import { ObservabilityService } from '../telemetry/observability.service';
import { SECURITY } from '../swagger/swagger.setup';
import { Right } from './operator/operator-rights';

@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('agents')
@Controller('admin/observability')
export class AdminObservabilityController {
  constructor(private readonly obs: ObservabilityService) {}

  @Get('agents')
  agents(@Query('hours') hours?: string) {
    return this.obs.getEcosystemOverview(hours ? Number(hours) : 24);
  }

  @Get('events')
  events(
    @Query('hours') hours?: string,
    @Query('limit') limit?: string,
    @Query('agent') agent?: string,
    @Query('symbol') symbol?: string,
    @Query('eventType') eventType?: string,
    @Query('correlationId') correlationId?: string,
  ) {
    return this.obs.getDomainEvents({
      hours: hours ? Number(hours) : 24,
      limit: limit ? Number(limit) : 120,
      agent,
      symbol,
      eventType,
      correlationId,
    });
  }

  @Get('agents/:id/timeline')
  timeline(@Param('id') id: string, @Query('hours') hours?: string) {
    return this.obs.getAgentTimeline(id, hours ? Number(hours) : 24);
  }

  @Get('trace/:id')
  trace(@Param('id') id: string) {
    return this.obs.traceCorrelation(id);
  }
}
