import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Matches } from 'class-validator';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { Right } from '../admin/operator/operator-rights';
import { SECURITY } from '../swagger/swagger.setup';
import { DecisionAuditService } from './decision-audit.service';

/** One day reads a few hundred rows and a week of candles: a person, never a loop. */
const AUDIT_LIMIT = { route: { ttl: 60_000, limit: 20 } };

export class AuditDayParams {
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
  day!: string;
}

/** Why the paper agents decided what they decided, for one Indian trading day. Read-only, owner and operators only. */
@ApiTags('admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('agents')
@Controller('admin/decision-audit')
export class DecisionAuditController {
  constructor(private readonly audits: DecisionAuditService) {}

  @Get(':day')
  @Throttle(AUDIT_LIMIT)
  @ApiOperation({ summary: 'Audit every decision of the paper agents on one day (YYYY-MM-DD, India).' })
  day(@Param() params: AuditDayParams) {
    return this.audits.day(params.day);
  }
}
