import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAccessGuard } from './admin-access.guard';
import { MarketSessionOrchestratorService } from '../session-orchestrator/market-session-orchestrator.service';
import { SECURITY } from '../swagger/swagger.setup';
import { NoReason, Right } from './operator/operator-rights';

@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Right('agents')
@Controller('admin/session')
@UseGuards(AdminAccessGuard)
export class AdminSessionController {
  constructor(private readonly session: MarketSessionOrchestratorService) {}

  @Right('look')
  @Get('status')
  status() {
    return this.session.status();
  }

  @NoReason()
  @Post('run')
  run() {
    return this.session.tick();
  }
}
