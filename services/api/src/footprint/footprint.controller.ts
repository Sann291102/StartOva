import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { FOOTPRINT_TIMEFRAMES, type FootprintTimeframe } from '@startova/market-data';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { marketDisplayEnabled } from '../workstation/market-intel.service';
import { FootprintAccessService, FootprintGuard, type FootprintAccess } from './footprint.access';
import { CHART_TIMES, FootprintService, type ChartRequest, type ChartTime } from './footprint.service';

/** Charts on one screen. The screen asks for all of them in one request. */
export const MAX_CHARTS = 4;
const KEY = '(NSE|BSE|NSE_FNO|BSE_FNO):[A-Z0-9&._-]{1,60}';
const CHART = `${KEY}:(1|5|15|60)(:\\d{13})?`;
const CHARTS_RE = new RegExp(`^${CHART}(,${CHART}){0,${MAX_CHARTS - 1}}$`);
/** One request every two seconds per tab, with room for a few tabs. */
const BARS_LIMIT = { route: { ttl: 60_000, limit: 150 } };
const CANDLES_LIMIT = { route: { ttl: 60_000, limit: 60 } };
const COVERAGE_LIMIT = { route: { ttl: 60_000, limit: 60 } };
const SUMMARY_LIMIT = { route: { ttl: 60_000, limit: 60 } };
/** Opening asks the one data connection for a contract, so it has less room than reading. */
const OPEN_LIMIT = { route: { ttl: 60_000, limit: 20 } };
const STAND_LIMIT = { route: { ttl: 60_000, limit: 60 } };
/** A search runs beside the live prices of everybody. */
const SEARCH_LIMIT = { route: { ttl: 60_000, limit: 60 } };
const TIMES = Object.keys(CHART_TIMES);
const NAME = /^[A-Z0-9&._ -]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOST_STRIKE = 10_000_000;

export class OpenBody {
  @ApiProperty({ required: false, description: 'The whole key, where it is known.', example: 'NSE_FNO:BANKNIFTY-JAN2027-62300-CE' })
  @IsOptional()
  @IsString()
  @Matches(new RegExp(`^${KEY}$`))
  key?: string;

  @ApiProperty({ required: false, description: 'The share, index or underlying on the chart, as the app names it.', example: 'BANKNIFTY' })
  @ValidateIf((o: OpenBody) => !o.key)
  @IsString()
  @Matches(NAME)
  symbol?: string;

  @ApiProperty({ required: false, description: 'With `strike` and `side`: the option on the chart.', example: '2027-01-25' })
  @IsOptional()
  @IsString()
  @Matches(DAY)
  expiry?: string;

  @ApiProperty({ required: false, example: 62300 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MOST_STRIKE)
  strike?: number;

  @ApiProperty({ required: false, enum: ['CE', 'PE'] })
  @IsOptional()
  @IsIn(['CE', 'PE'])
  side?: 'CE' | 'PE';

  @ApiProperty({ enum: TIMES, description: 'The time of one candle on the chart.' })
  @IsIn(TIMES)
  time!: ChartTime;
}

export class StandQuery {
  @ApiProperty({ example: 'NSE_FNO:BANKNIFTY-JAN2027-62300-CE' })
  @IsString()
  @Matches(new RegExp(`^${KEY}$`))
  key!: string;

  @ApiProperty({ enum: TIMES })
  @IsIn(TIMES)
  time!: ChartTime;
}

export class SearchQuery {
  @ApiProperty({ required: false, example: 'BANKNIFTY 25 Jan 62,300' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiProperty({ enum: ['SHARE', 'FUTURE', 'OPTION'] })
  @IsIn(['SHARE', 'FUTURE', 'OPTION'])
  kind!: 'SHARE' | 'FUTURE' | 'OPTION';

  @IsOptional()
  @IsString()
  @Matches(NAME)
  underlying?: string;

  @IsOptional()
  @IsString()
  @Matches(DAY)
  expiry?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MOST_STRIKE)
  strike?: number;

  @IsOptional()
  @IsIn(['CE', 'PE'])
  side?: 'CE' | 'PE';
}

export class BarsQuery {
  @ApiProperty({ description: `Up to ${MAX_CHARTS} charts, each EXCHANGE:SYMBOL:MINUTES, with the start of the oldest wanted candle (epoch ms) on an update.`, example: 'NSE:RELIANCE:5,NSE_FNO:NIFTY-DEC2026-24000-CE:5' })
  @IsString()
  @MaxLength(400)
  @Matches(CHARTS_RE)
  charts!: string;
}

export class CandlesQuery {
  @ApiProperty({ example: 'BSE:RELIANCE' })
  @IsString()
  @Matches(new RegExp(`^${KEY}$`))
  key!: string;

  @ApiProperty({ enum: FOOTPRINT_TIMEFRAMES })
  @Type(() => Number)
  @IsIn([...FOOTPRINT_TIMEFRAMES])
  tf!: FootprintTimeframe;
}

export class CoverageQuery {
  @IsOptional()
  @IsString()
  @IsIn(['EQUITY', 'INDEX_FUT', 'STOCK_FUT', 'OPTIDX', 'OPTSTK'])
  type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9&._-]+$/)
  underlying?: string;

  @IsOptional()
  @IsString()
  @IsIn(['RECORDING', 'SUBSCRIBED_NO_TICKS', 'UNSUBSCRIBED_BUDGET', 'UNAVAILABLE_PROVIDER', 'MARKET_CLOSED', 'HIST_ONLY', 'NOT_COLLECTED'])
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export function readCharts(charts: string): ChartRequest[] {
  return charts.split(',').map((c) => {
    const [exchange, symbol, tf, from] = c.split(':');
    return { key: `${exchange}:${symbol}`, timeframe: Number(tf) as FootprintTimeframe, ...(from ? { from: Number(from) } : {}) };
  });
}

/**
 * The footprint inside StartOva Intelligence: sold and bought volume at each price,
 * the side estimated. Market-wide; the one thing it writes is which contract a person
 * opened. Three doors, in this order: signed in, the Intelligence subscription, a server
 * that may show market data.
 */
@ApiTags('Intelligence (footprint)')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 401, description: 'No valid access token.' })
@ApiResponse({ status: 403, description: 'No Intelligence access, or the footprint is not open for this account (reason in the body).' })
@UseGuards(AuthGuard, IntelligenceAccessGuard, FootprintGuard)
@Controller('footprint')
export class FootprintController {
  constructor(private readonly footprint: FootprintService) {}

  /** The stocks and F&O contracts that are recorded, and the state of market, feed and storage. */
  @Get('status')
  status() {
    return this.footprint.status();
  }

  /**
   * "Open in Footprints": the instrument of a chart, found by the server from what the
   * chart shows. A contract that is not collected is asked for, once for a person.
   */
  @Post('open')
  @HttpCode(200)
  @Throttle(OPEN_LIMIT)
  open(@Req() req: { user: { sub: string } }, @Body() { time, ...ask }: OpenBody) {
    return this.footprint.open(req.user.sub, ask, time);
  }

  /** How one instrument stands with its footprint. Starts nothing. */
  @Get('instrument')
  @Throttle(STAND_LIMIT)
  stand(@Query() q: StandQuery) {
    return this.footprint.stand(q.key, q.time);
  }

  /** Shares, futures and options by words and choices, collected or not. */
  @Get('search')
  @Throttle(SEARCH_LIMIT)
  search(@Query() q: SearchQuery) {
    return this.footprint.search({ ...q, limit: 100 });
  }

  /** Transparent coverage summary and filtered/paginated instrument state. */
  @Get('coverage')
  @Throttle(COVERAGE_LIMIT)
  coverage(@Query() q: CoverageQuery) {
    return this.footprint.coverage(q);
  }

  /** Read-only observational order-flow summary (side estimated via tick rule). */
  @Get('summary')
  @Throttle(SUMMARY_LIMIT)
  summary(@Query() q: CandlesQuery) {
    return this.footprint.summary(q.key, q.tf);
  }

  @Get('bars')
  @Throttle(BARS_LIMIT)
  bars(@Query() q: BarsQuery) {
    return this.footprint.bars(readCharts(q.charts));
  }

  @Get('candles')
  @Throttle(CANDLES_LIMIT)
  candles(@Query() q: CandlesQuery) {
    return this.footprint.candles(q.key, q.tf);
  }
}

/** Whether the caller sees the Footprint view at all. Says nothing about anyone else. */
@ApiTags('Intelligence (footprint)')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('footprint')
export class FootprintAccessController {
  constructor(private readonly access: FootprintAccessService, private readonly footprint: FootprintService) {}

  @Get('access')
  async mine(@Req() req: { user: { sub: string } }): Promise<FootprintAccess> {
    const decision = await this.access.decide(req.user.sub);
    // Where nothing is recorded, a subscriber gets no empty view. A recorder that is only down keeps it.
    return decision.available && (await this.footprint.isOff()) ? { available: false, reason: 'off' } : decision;
  }

  /**
   * Whether this server has a Footprint view to give. The page before buying asks, so that
   * nobody is sold a view that is not there. The same for everyone; it opens nothing.
   */
  @Get('offered')
  async offered(): Promise<{ offered: boolean }> {
    return { offered: marketDisplayEnabled() && !(await this.footprint.isOff()) };
  }
}
