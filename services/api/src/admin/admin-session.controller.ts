import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAccessGuard } from './admin-access.guard';
import { MarketSessionOrchestratorService } from '../session-orchestrator/market-session-orchestrator.service';
import { SECURITY } from '../swagger/swagger.setup';

@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Controller('admin/session')
@UseGuards(AdminAccessGuard)
export class AdminSessionController {
  constructor(private readonly session: MarketSessionOrchestratorService) {}

  @Get('status')
  status() {
    return this.session.status();
  }

  @Post('run')
  run() {
    return this.session.tick();
  }
}
