import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiProperty, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsDate, IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { ADMIN_REASON_MAX, ADMIN_REASON_MIN } from './intelligence-access';
import { IntelligenceAccessService } from './intelligence-access.service';
import { Right } from '../admin/operator/operator-rights';

/** A person clicking in the console, never a loop. */
const ADMIN_WRITE_LIMIT = { route: { ttl: 60_000, limit: 20 } };

export class AccessLookupQuery {
  @ApiProperty({ format: 'email', description: 'The customer to look up.' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class AccessChangeDto {
  @ApiProperty({ format: 'email', description: 'The customer whose access changes.' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: ADMIN_REASON_MIN, maxLength: ADMIN_REASON_MAX, description: 'Why. Stored with the change and in the audit log.' })
  @IsString()
  @MinLength(ADMIN_REASON_MIN)
  @MaxLength(ADMIN_REASON_MAX)
  reason!: string;

  @ApiProperty({ description: 'ISO 8601 instant when this change ends, at most 400 days ahead.', example: '2027-03-31T18:29:59.000Z' })
  @Type(() => Date)
  @IsDate()
  expiresAt!: Date;
}

type AdminRequest = { user?: { sub?: string; email?: string } };

/**
 * M5 phase 3: grant or revoke StartOva Intelligence for one customer, owner
 * and admins only. Same double gate as every admin route (AdminAccessGuard:
 * `ADMIN_API_TOKEN` plus an admin identity). Every change needs a reason and
 * an expiry date, and writes an audit row naming the admin. Nothing here
 * takes payment: checkout for the add-on is a separate, later phase.
 */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('access')
@Controller('admin/intelligence-access')
export class AdminIntelligenceAccessController {
  constructor(private readonly access: IntelligenceAccessService) {}

  /** One customer's decision and their grant / revoke history (newest first, at most 50). */
  @Get()
  view(@Query() q: AccessLookupQuery) {
    return this.access.adminView(q.email);
  }

  @Post('grant')
  @Throttle(ADMIN_WRITE_LIMIT)
  grant(@Body() body: AccessChangeDto, @Req() req: AdminRequest) {
    return this.access.adminSet({ email: body.email, granted: true, reason: body.reason, expiresAt: body.expiresAt, actor: actor(req) });
  }

  @Post('revoke')
  @Throttle(ADMIN_WRITE_LIMIT)
  revoke(@Body() body: AccessChangeDto, @Req() req: AdminRequest) {
    return this.access.adminSet({ email: body.email, granted: false, reason: body.reason, expiresAt: body.expiresAt, actor: actor(req) });
  }
}

function actor(req: AdminRequest): { id: string; email: string | null } {
  return { id: req.user?.sub ?? 'unknown', email: req.user?.email ?? null };
}
