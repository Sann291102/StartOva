import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsNumber, IsOptional, Matches, Max, Min, ValidateNested } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SYMBOL_RE } from '../markets/watchlists.service';
import { SECURITY } from '../swagger/swagger.setup';
import { ALERT_KINDS, type AlertKind } from './alert-rules';
import { AlertsService } from './alerts.service';

type AuthedRequest = { user: { sub: string } };
const MOST = 10_000_000;

/** The line of a chart, as it stood at one of its newest candles. */
export class AlertLineDto {
  @ApiProperty({ description: 'The candle at which the line has the price `value`: one of the last days.' })
  @IsISO8601({ strict: true })
  from!: string;

  @ApiProperty({ description: 'What the line moves with every candle, up or down.' })
  @IsNumber({ maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false })
  @Min(-MOST)
  @Max(MOST)
  step!: number;

  @ApiPropertyOptional({ enum: [1, 5, 15, 60], description: 'Minutes of one candle; left out for daily candles.' })
  @IsOptional()
  @IsIn([1, 5, 15, 60])
  minutes?: number;
}

export class CreateAlertDto {
  @ApiProperty({ example: 'RELIANCE' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(SYMBOL_RE, { message: 'symbol is not a symbol' })
  symbol!: string;

  @ApiProperty({ enum: ALERT_KINDS, description: 'Price at or above, at or below, a move of the day in percent, or a line the person drew.' })
  @IsIn(ALERT_KINDS)
  kind!: AlertKind;

  @ApiProperty({ minimum: 0.01, maximum: MOST, description: 'Typed by the person. A price, or percent for MOVE.' })
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  @Max(MOST)
  value!: number;

  @ApiPropertyOptional({ type: AlertLineDto, description: 'Needed for LINE_ABOVE and LINE_BELOW, and for no other kind.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AlertLineDto)
  line?: AlertLineDto;

  @ApiPropertyOptional({ description: 'Also by email, to a confirmed address.' })
  @IsOptional()
  @IsBoolean()
  byEmail?: boolean;
}

export class ChangeAlertDto {
  @ApiPropertyOptional({ enum: ALERT_KINDS })
  @IsOptional()
  @IsIn(ALERT_KINDS)
  kind?: AlertKind;

  @ApiPropertyOptional({ minimum: 0.01, maximum: MOST })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  @Max(MOST)
  value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  byEmail?: boolean;

  @ApiPropertyOptional({ description: 'true pauses it; false turns a paused or sent alert on again.' })
  @IsOptional()
  @IsBoolean()
  paused?: boolean;
}

/** The person's own price alerts. */
@ApiTags('Alerts')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.alerts.list(req.user.sub);
  }

  @Throttle({ route: { limit: 30, ttl: 60_000 } })
  @Post()
  create(@Req() req: AuthedRequest, @Body() dto: CreateAlertDto) {
    return this.alerts.create(req.user.sub, dto);
  }

  @Throttle({ route: { limit: 60, ttl: 60_000 } })
  @Patch(':id')
  change(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeAlertDto) {
    return this.alerts.change(req.user.sub, id, dto);
  }

  @HttpCode(204)
  @Delete(':id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.remove(req.user.sub, id);
  }
}
