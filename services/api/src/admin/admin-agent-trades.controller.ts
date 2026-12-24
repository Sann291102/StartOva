import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SECURITY } from '../swagger/swagger.setup';
import { AdminAccessGuard } from './admin-access.guard';
import { AgentTradesService } from './agent-trades.service';
import { Right } from './operator/operator-rights';

/**
 * What the paper agents hold and did, for the owner and admins only. Both
 * routes are reads: nothing here opens, closes or arms anything.
 */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Right('agents')
@Controller('admin/execution')
@UseGuards(AdminAccessGuard)
export class AdminAgentTradesController {
  constructor(private readonly trades: AgentTradesService) {}

  /**
   * Every open agent position with its agent, live stop, target and P&L, from
   * both executors. Reports `profileEnabled`, so a disarmed profile still
   * managing a position it holds is visible as that.
   */
  @Get('positions')
  positions() {
    return this.trades.positions();
  }

  /** Detected, planned, approved, submitted, filled, open and closed as separate counts, and each opportunity with who decided what and why. `hours` is 1-720. */
  @Get('agent-activity')
  activity(@Query('hours') hours?: string) {
    return this.trades.activity(hours);
  }
}
