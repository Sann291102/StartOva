import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { DisplayAudienceService } from './display-audience.service';
import { Right } from '../admin/operator/operator-rights';

/**
 * Operators only (AdminAccessGuard: an operator session, or an admin JWT plus
 * the admin token). Counts only, no customer identities.
 */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('look')
@Controller('admin/market-data')
export class AdminMarketDataController {
  constructor(private readonly audience: DisplayAudienceService) {}

  /** How prices are shown now, and distinct signed-in customers per IST day. */
  @Get('audience')
  get(@Query('days') days?: string) {
    return this.audience.audience(days ? Number(days) : 30);
  }
}
