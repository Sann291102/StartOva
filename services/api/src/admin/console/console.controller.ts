import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsBoolean, IsDate, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { SECURITY } from '../../swagger/swagger.setup';
import { AdminAccessGuard } from '../admin-access.guard';
import { OperatorService } from '../operator/operator.service';
import { NoReason, OPERATOR_ROLES, Right, type AdminActor, type OperatorRole } from '../operator/operator-rights';
import { AUDIT_GROUPS, CUSTOMER_GROUPS, ConsoleService, type AuditGroup, type CustomerGroup } from './console.service';

/** A person who clicks, never a loop. */
const WRITES = { route: { ttl: 60_000, limit: 20 } };

export class CustomersQuery {
  @ApiPropertyOptional({ description: 'A part of the email address.' })
  @IsOptional() @IsString() @MaxLength(254)
  q?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_GROUPS })
  @IsOptional() @IsIn(CUSTOMER_GROUPS)
  group?: CustomerGroup;

  @ApiPropertyOptional({ description: 'From 0.' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_000)
  page?: number;
}

export class AuditQuery {
  @ApiPropertyOptional({ enum: AUDIT_GROUPS })
  @IsOptional() @IsIn(AUDIT_GROUPS)
  group?: AuditGroup;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(80)
  eventType?: string;

  @ApiPropertyOptional({ description: 'An email address, or the beginning of an address in the network.' })
  @IsOptional() @IsString() @MaxLength(254)
  q?: string;

  @ApiPropertyOptional({ description: 'How far back, at most 90 days.' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(24 * 90)
  hours?: number;

  @ApiPropertyOptional({ description: 'Only what is older than this moment, for the next page.' })
  @IsOptional() @Type(() => Date) @IsDate()
  before?: Date;
}

export class OperatorRoleDto {
  @ApiProperty({ enum: OPERATOR_ROLES })
  @IsIn(OPERATOR_ROLES)
  role!: OperatorRole;
}

export class OperatorEnabledDto {
  @ApiProperty({ description: 'False closes the console for this operator at once.' })
  @IsBoolean()
  enabled!: boolean;
}

type AdminRequest = { adminActor: AdminActor };

/** What the operator console needs beside the older reads. Every write asks for a reason and is recorded (`AdminActionInterceptor`). */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Controller('admin')
export class ConsoleController {
  constructor(private readonly console: ConsoleService, private readonly sessions: OperatorService) {}

  /** Who I am here and what I may do. */
  @Right('look')
  @Get('me')
  me(@Req() req: AdminRequest) {
    return this.console.me(req.adminActor);
  }

  /** Lock or sign-out: the session that asks is over. Which one is read from its own signed key, never from a body. */
  @Right('look')
  @NoReason()
  @HttpCode(200)
  @Post('me/end-session')
  async endSession(@Headers('x-operator-assertion') assertion?: string) {
    if (assertion) await this.sessions.endSession(assertion);
    return { ok: true };
  }

  @Right('look')
  @Get('attention')
  attention(@Req() req: AdminRequest) {
    return this.console.attention(req.adminActor);
  }

  @Right('people')
  @Get('customers')
  customers(@Query() q: CustomersQuery) {
    return this.console.customers({ q: q.q, group: q.group ?? 'all', page: q.page ?? 0 });
  }

  @Right('people')
  @Get('customers/:id')
  customer(@Param('id', ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return this.console.customer(id, req.adminActor);
  }

  @Right('help')
  @Throttle(WRITES)
  @Post('customers/:id/verification')
  sendVerification(@Param('id', ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return this.console.sendVerification(id, req.adminActor);
  }

  @Right('help')
  @Throttle(WRITES)
  @Post('customers/:id/password-reset')
  sendPasswordReset(@Param('id', ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return this.console.sendPasswordReset(id, req.adminActor);
  }

  @Right('help')
  @Throttle(WRITES)
  @Post('customers/:id/sign-out')
  signOut(@Param('id', ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return this.console.signOutEverywhere(id, req.adminActor);
  }

  @Right('audit')
  @Get('audit-log')
  audit(@Query() q: AuditQuery) {
    return this.console.audit({ group: q.group ?? 'all', eventType: q.eventType, q: q.q, hours: q.hours ?? 24, before: q.before });
  }

  @Right('audit')
  @Get('audit-log/totals')
  auditTotals(@Query() q: AuditQuery) {
    return this.console.auditTotals(q.hours ?? 24);
  }

  @Right('messages')
  @Get('announcements')
  announcements() {
    return this.console.announcements();
  }

  @Right('accounts')
  @Get('operators')
  operators() {
    return this.console.operators();
  }

  @Right('accounts')
  @Throttle(WRITES)
  @Post('operators/:id/role')
  setRole(@Param('id', ParseUUIDPipe) id: string, @Body() body: OperatorRoleDto, @Req() req: AdminRequest) {
    return this.console.setOperator(id, { role: body.role }, req.adminActor);
  }

  @Right('accounts')
  @Throttle(WRITES)
  @Post('operators/:id/enabled')
  setEnabled(@Param('id', ParseUUIDPipe) id: string, @Body() body: OperatorEnabledDto, @Req() req: AdminRequest) {
    return this.console.setOperator(id, { enabled: body.enabled }, req.adminActor);
  }
}
