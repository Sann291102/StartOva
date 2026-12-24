import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { EvidenceParams } from '../workstation/workstation.controller';
import { AdminChartService } from './admin-chart.service';
import { Right } from '../admin/operator/operator-rights';

/** Each request asks the bridge for five days of candles: a person, never a loop. */
const ADMIN_CHART_LIMIT = { route: { ttl: 60_000, limit: 30 } };

/**
 * StartOva Intelligence admin chart (M5 phase 2): structure overlays with
 * prices and the zone agent's paper trades. Owner and admins only, behind the
 * composed double factor (operator token + admin identity). Read-only.
 */
@ApiTags('admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('agents')
@Controller('admin/intelligence-chart')
export class AdminChartController {
  constructor(private readonly charts: AdminChartService) {}

  @Get(':symbol')
  @Throttle(ADMIN_CHART_LIMIT)
  chart(@Param() params: EvidenceParams) {
    return this.charts.chart(params.symbol);
  }
}
