import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { IntelligenceOpsService } from './intelligence-ops.service';
import { Right } from '../admin/operator/operator-rights';

/** A person reloading a page, never a loop: the carry-over preview reads every watch row. */
const OPS_READ_LIMIT = { route: { ttl: 60_000, limit: 30 } };

/**
 * PR E: how StartOva Intelligence is running (scan, passes, live push, pins)
 * and what remains of the retired customer Sentinel workspace, for the owner
 * and admins. Read only. Same double gate as every admin route
 * (AdminAccessGuard: `ADMIN_API_TOKEN` plus an admin identity).
 */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('agents')
@Controller('admin/intelligence-ops')
export class AdminIntelligenceOpsController {
  constructor(private readonly ops: IntelligenceOpsService) {}

  @Get()
  @Throttle(OPS_READ_LIMIT)
  overview() {
    return this.ops.overview();
  }
}
