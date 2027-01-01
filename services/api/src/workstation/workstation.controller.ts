import { Controller, Delete, Get, Param, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { AgentsAccessGuard } from './agents-access.guard';
import { ChartEventsService } from './chart-events.service';
import { EvidenceRecordService } from './evidence-record.service';
import { IntelligenceAccessGuard } from './intelligence-access.guard';
import { IntelligenceAccessService } from './intelligence-access.service';
import { IntelligencePinsService } from './intelligence-pins.service';
import { LiveEventsService } from './live-events.service';
import { MarketIntelService } from './market-intel.service';
import { MotionService } from './motion.service';
import { StageService } from './stage.service';
import { STAGE_CANDLE_SYMBOLS } from './stage';
import { WORKSTATION_SYSTEMS, WorkstationService, type WorkstationSystem } from './workstation.service';

type AuthedRequest = { user: { sub: string } };

/** Pin writes: a person clicking, never a loop. */
const PIN_WRITE_LIMIT = { route: { ttl: 60_000, limit: 30 } };
/** Live stream opens: a tab connecting and reconnecting, never a storm. */
const STREAM_OPEN_LIMIT = { route: { ttl: 60_000, limit: 20 } };

type StreamRequest = { user: { sub: string; exp?: number }; on(event: 'close', fn: () => void): void };
type StreamResponse = {
  writeHead(status: number, headers: Record<string, string>): void;
  write(chunk: string): boolean;
  end(body?: string): void;
  writableLength?: number;
  flushHeaders?: () => void;
};

export class MarketQuery {
  @ApiProperty({ required: false, enum: ['top', 'all'], default: 'top', description: 'top: 25 rows per board; all: every candidate.' })
  @IsOptional()
  @IsIn(['top', 'all'])
  rows?: 'top' | 'all';
}

/** "A,B,C": 1 to 12 symbols, each as the boards show it. */
const STAGE_SYMBOLS_RE = new RegExp(`^[A-Z0-9&_-]{1,30}(,[A-Z0-9&_-]{1,30}){0,${STAGE_CANDLE_SYMBOLS - 1}}$`);

export class StageCandlesQuery {
  @ApiProperty({ description: `Comma-separated symbols, at most ${STAGE_CANDLE_SYMBOLS}.`, example: 'RELIANCE,M&M' })
  @IsString()
  @MaxLength(400)
  @Matches(STAGE_SYMBOLS_RE)
  symbols!: string;
}

export class ActivityQuery {
  @ApiProperty({ required: false, minimum: 1, maximum: 100, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiProperty({ required: false, description: 'Opaque cursor from the previous page.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9_-]+$/)
  cursor?: string;

  @ApiProperty({ required: false, enum: WORKSTATION_SYSTEMS })
  @IsOptional()
  @IsIn([...WORKSTATION_SYSTEMS])
  system?: WorkstationSystem;

  @ApiProperty({ required: false, description: 'Only runs this agent took part in (agent id, e.g. market-intelligence). Last 24 h.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z0-9-]+$/)
  agent?: string;

  @ApiProperty({ required: false, description: 'Only runs for this instrument symbol (e.g. NIFTY). Last 24 h.' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9&_-]+$/)
  symbol?: string;
}

export class AgentParams {
  @ApiProperty({ enum: WORKSTATION_SYSTEMS })
  @IsIn([...WORKSTATION_SYSTEMS])
  system!: WorkstationSystem;

  @ApiProperty({ description: 'Agent id as the roster gives it (e.g. zone-detector).' })
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z0-9-]+$/)
  name!: string;
}

export class EvidenceParams {
  @ApiProperty({ description: 'Instrument symbol as the boards show it (e.g. RELIANCE, M&M).' })
  @IsString()
  @MaxLength(30)
  @Matches(/^[A-Z0-9&_-]+$/)
  symbol!: string;
}

/**
 * Customer API for the StartOva Intelligence screen.
 *
 * Prefix `workstation`, not `intelligence`: that prefix already belongs to the
 * Sentinel service's internal controller, and `sentinel-intelligence` /
 * `admin/intelligence` exist on this API (blueprint §4).
 *
 * Access (M5 phase 3): IntelligenceAccessGuard. With the add-on gate off it
 * is the existing `sentinel` capability; with it on, existing Sentinel
 * subscribers keep access and new ones need the Intelligence add-on (see
 * intelligence-access.ts). An admin grant or revoke wins either way. The user
 * id always comes from the verified JWT, never from a query parameter.
 *
 * Read-only, except the caller's own pins (milestone 4), which are scoped to
 * the JWT's user id. No route can start, stop or steer an agent, or place,
 * prepare or prefill an order.
 */
@ApiTags('Intelligence (workstation)')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 401, description: 'No valid access token.' })
@ApiResponse({ status: 403, description: 'No Intelligence access (reason in the body).' })
@UseGuards(AuthGuard, IntelligenceAccessGuard)
@Controller('workstation')
export class WorkstationController {
  constructor(
    private readonly workstation: WorkstationService,
    private readonly marketIntel: MarketIntelService,
    private readonly evidenceRecords: EvidenceRecordService,
    private readonly pins: IntelligencePinsService,
    private readonly chart: ChartEventsService,
    private readonly live: LiveEventsService,
    private readonly stageData: StageService,
    private readonly motionData: MotionService,
  ) {}

  /**
   * M6 live push: a Server-Sent Events stream of change notices for the
   * Intelligence screen (`pass`, `agents`, `market`), never data. The screen
   * re-reads the matching route on each notice, so every guard still applies.
   * Bearer header only (the web reads it with fetch), never a token in a URL.
   * The stream ends when the access token expires, when access is revoked
   * (checked every minute) or on shutdown; the screen reconnects with a fresh
   * token and keeps polling meanwhile. 503 when this replica is full.
   */
  // Not in the reference: "Try it out" on an endless stream never returns.
  @ApiExcludeEndpoint()
  @Throttle(STREAM_OPEN_LIMIT)
  @Get('stream')
  stream(@Req() req: StreamRequest, @Res() res: StreamResponse): void {
    const result = this.live.subscribe(req.user.sub, req.user.exp, {
      write: (chunk) => res.write(chunk),
      end: () => res.end(),
      buffered: () => res.writableLength ?? 0,
    }, Date.now(), () =>
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      }),
    );
    if (!result.ok) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '30' });
      res.end(JSON.stringify({ statusCode: 503, message: 'Live updates are busy on this server; the screen keeps refreshing on its own.' }));
      return;
    }
    req.on('close', result.close);
  }

  /** Every agent on the roster with its current state. Polled by the screen. */
  @Get('agents')
  @UseGuards(AgentsAccessGuard)
  async agents(@Req() req: AuthedRequest) {
    return this.workstation.agents(req.user.sub, await this.workstation.isAdmin(req.user.sub));
  }

  /**
   * One agent in detail: schedule, health from its own runs (24 h), its recent
   * report lines (market-wide or the caller's own runs; never an error text)
   * and, for a pipeline agent, its votes across the last pass's open setups.
   * 404 for an agent not on the roster.
   */
  @Get('agents/:system/:name')
  @UseGuards(AgentsAccessGuard)
  @ApiResponse({ status: 404, description: 'No such agent on the roster.' })
  async agentDetail(@Req() req: AuthedRequest, @Param() params: AgentParams) {
    const admin = await this.workstation.isAdmin(req.user.sub);
    return this.workstation.agentDetail(req.user.sub, params.system, params.name, Date.now(), admin);
  }

  /**
   * The decision list: every open setup of the last finished pass, how far it
   * got through the gating checks, which checks hold it back, and its vote
   * counts. Evidence only: no price, level, size or instruction. Market-wide.
   */
  @Get('decisions')
  @UseGuards(AgentsAccessGuard)
  decisions() {
    return this.workstation.decisions();
  }

  /** Agent runs, newest first, cursor-paginated. Market-wide runs plus the caller's own. */
  @Get('activity')
  @UseGuards(AgentsAccessGuard)
  activity(@Req() req: AuthedRequest, @Query() query: ActivityQuery) {
    return this.workstation.activity(req.user.sub, query);
  }

  /** The Intelligence pipeline: stage definitions, the latest pass (live counts while it runs), the last good pass, history. */
  @Get('pipeline')
  pipeline() {
    return this.workstation.pipeline();
  }

  /** Today's run counts and the last good run, for the Sentinel Core panel. */
  @Get('core')
  @UseGuards(AgentsAccessGuard)
  core() {
    return this.workstation.core();
  }

  /**
   * Breadth, sector strength, index strength and the Bullish Strength /
   * Bearish Strength boards, all from one live-feed snapshot (milestone 2).
   * Market-wide and the same for every caller. `rows=all` lists every
   * candidate on each board instead of the top 25 (same ranks).
   */
  @Get('market')
  market(@Query() q: MarketQuery) {
    return this.marketIntel.snapshot(new Date(), { allRows: q.rows === 'all' });
  }

  /**
   * The market stage: every ranked F&O stock with its percent path from the
   * previous close at each closed 5-minute candle, its volume shape (no price
   * labels) and its setup state per side. A stock without a price or without
   * candles carries a reason; nothing is estimated. Market-wide and the same
   * for every caller.
   */
  @Get('stage')
  stage() {
    return this.stageData.stage();
  }

  /** This session's closed 5-minute candles for the stage's large cards: exchange prices and volume only. */
  @Get('stage/candles')
  stageCandles(@Query() q: StageCandlesQuery) {
    return this.stageData.candles(q.symbols.split(','));
  }

  /**
   * The moving pictures ("In motion"): one ready answer for the opening range,
   * the breakout clock, money traded by sector, the tide and the stocks that
   * trade more than usual. Worked out from the closed 5-minute candles the
   * scan stored, once for everybody. Facts of the day only; a stock that
   * cannot be read is named with its reason. Market-wide.
   */
  @Get('motion')
  motion() {
    return this.motionData.motion();
  }

  /** How far each F&O stock moves on a normal day, from the stored daily candles of the last 60 sessions. Market-wide. */
  @Get('motion/calm')
  calm() {
    return this.motionData.calm();
  }

  /**
   * Milestone 4: the evidence record for one symbol, per side: the open
   * record's latest entry and its history (newest first, at most 50), or what
   * the latest scan shows when nothing is recorded. Describes price structure
   * only: no price, zone edge, level, size or instruction is returned, and no
   * paper trade. Market-wide and the same for every caller.
   */
  @Get('evidence/:symbol')
  evidence(@Param() params: EvidenceParams) {
    return this.evidenceRecords.evidence(params.symbol);
  }

  /**
   * Milestone 5: chart markers for one symbol from the latest structure scan:
   * a time, a kind, a side and fixed words per event (last two sessions, at
   * most 120). No price, zone edge or VWAP value is returned (owner decision,
   * 2026-12-20). The candles themselves come from the same feed route the
   * trade chart uses. Market-wide and the same for every caller.
   */
  @Get('chart/:symbol')
  chartEvents(@Param() params: EvidenceParams) {
    return this.chart.events(params.symbol);
  }

  /** The caller's pinned symbols, newest first (at most 20). */
  @Get('pins')
  listPins(@Req() req: AuthedRequest) {
    return this.pins.list(req.user.sub);
  }

  /** Pin a symbol to the caller's watch. Idempotent; 409 past 20 pins. */
  @Put('pins/:symbol')
  @Throttle(PIN_WRITE_LIMIT)
  @ApiResponse({ status: 409, description: 'Already at the pin limit.' })
  pin(@Req() req: AuthedRequest, @Param() params: EvidenceParams) {
    return this.pins.pin(req.user.sub, params.symbol);
  }

  /** Unpin a symbol from the caller's watch. Idempotent. */
  @Delete('pins/:symbol')
  @Throttle(PIN_WRITE_LIMIT)
  unpin(@Req() req: AuthedRequest, @Param() params: EvidenceParams) {
    return this.pins.unpin(req.user.sub, params.symbol);
  }
}

/**
 * The caller's own Intelligence access decision, for the screen's locked
 * view (M5 phase 3). Signed-in users only, any plan: it says whether they
 * have access and why, in words. It returns nothing about anyone else, and no
 * checkout: the add-on is not on sale yet.
 */
@ApiTags('Intelligence (workstation)')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 401, description: 'No valid access token.' })
@UseGuards(AuthGuard)
@Controller('workstation')
export class WorkstationAccessController {
  constructor(private readonly access: IntelligenceAccessService) {}

  @Get('access')
  mine(@Req() req: AuthedRequest) {
    return this.access.mine(req.user.sub);
  }
}
