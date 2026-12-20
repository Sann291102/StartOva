import { Body, CanActivate, Controller, Get, Injectable, NotFoundException, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, Max, Min } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { AUTOPILOT_TERMS_VERSION, MANDATE_BOUNDS as B, autopilotEnabled } from '../paper-execution/paper-autopilot';
import { SECURITY } from '../swagger/swagger.setup';
import { PaperAutopilotService } from './paper-autopilot.service';

/** A person clicking, never a loop. */
const WRITE_LIMIT = { route: { ttl: 60_000, limit: 20 } };

/** Hidden while PAPER_AUTOPILOT is not "on": the routes answer 404, as if they did not exist. */
@Injectable()
export class PaperAutopilotOnGuard implements CanActivate {
  canActivate(): boolean {
    if (!autopilotEnabled()) throw new NotFoundException();
    return true;
  }
}

export class ConsentDto {
  @ApiProperty({ enum: [AUTOPILOT_TERMS_VERSION], description: 'The terms version the customer read and agreed to.' })
  @IsIn([AUTOPILOT_TERMS_VERSION])
  termsVersion!: string;
}

export class MandateDto {
  @ApiProperty({ minimum: B.capitalAllocationPct.min, maximum: B.capitalAllocationPct.max })
  @Type(() => Number) @IsNumber() @Min(B.capitalAllocationPct.min) @Max(B.capitalAllocationPct.max)
  capitalAllocationPct!: number;

  @ApiProperty({ minimum: B.riskPerTradePct.min, maximum: B.riskPerTradePct.max })
  @Type(() => Number) @IsNumber() @Min(B.riskPerTradePct.min) @Max(B.riskPerTradePct.max)
  riskPerTradePct!: number;

  @ApiProperty({ minimum: B.maxOpenPositions.min, maximum: B.maxOpenPositions.max })
  @Type(() => Number) @IsInt() @Min(B.maxOpenPositions.min) @Max(B.maxOpenPositions.max)
  maxOpenPositions!: number;

  @ApiProperty({ minimum: B.maxOrdersPerDay.min, maximum: B.maxOrdersPerDay.max })
  @Type(() => Number) @IsInt() @Min(B.maxOrdersPerDay.min) @Max(B.maxOrdersPerDay.max)
  maxOrdersPerDay!: number;

  @ApiProperty({ minimum: B.maxLossPerDay.min, maximum: B.maxLossPerDay.max, description: 'Virtual rupees.' })
  @Type(() => Number) @IsInt() @Min(B.maxLossPerDay.min) @Max(B.maxLossPerDay.max)
  maxLossPerDay!: number;
}

type Authed = { user: { sub: string } };

/**
 * The customer's paper autopilot (M5 phase 4). Paper only; the caller's own
 * account only (user id from the verified session). Hidden unless
 * PAPER_AUTOPILOT=on, except pause and withdraw: those only ever stop new
 * paper trades, so they stay reachable whatever the switch says.
 */
@ApiTags('paper-autopilot')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('paper-autopilot')
export class PaperAutopilotController {
  constructor(private readonly autopilot: PaperAutopilotService) {}

  @Get()
  @UseGuards(PaperAutopilotOnGuard)
  status(@Req() req: Authed) {
    return this.autopilot.status(req.user.sub);
  }

  @Post('consent')
  @UseGuards(PaperAutopilotOnGuard)
  @Throttle(WRITE_LIMIT)
  consent(@Req() req: Authed, @Body() body: ConsentDto) {
    return this.autopilot.consent(req.user.sub, body.termsVersion);
  }

  @Put('limits')
  @UseGuards(PaperAutopilotOnGuard)
  @Throttle(WRITE_LIMIT)
  limits(@Req() req: Authed, @Body() body: MandateDto) {
    return this.autopilot.setMandate(req.user.sub, body);
  }

  @Post('start')
  @UseGuards(PaperAutopilotOnGuard)
  @Throttle(WRITE_LIMIT)
  start(@Req() req: Authed) {
    return this.autopilot.start(req.user.sub);
  }

  @Post('pause')
  @Throttle(WRITE_LIMIT)
  pause(@Req() req: Authed) {
    return this.autopilot.pause(req.user.sub);
  }

  @Post('withdraw')
  @Throttle(WRITE_LIMIT)
  withdraw(@Req() req: Authed) {
    return this.autopilot.withdraw(req.user.sub);
  }
}
