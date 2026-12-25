import { Body, Controller, Get, Optional, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiBody, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { EXPENSIVE_LIMIT } from '../common/throttling';
import { AuthGuard } from '../auth/auth.guard';
import { CapabilityGuard, RequiresCapability } from '../entitlements/capability.guard';
import { AiUsageService } from '../ai-usage/ai-usage.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { SECURITY } from '../swagger/swagger.setup';
import { SentinelApiService } from './sentinel.service';
import { SentinelRetiredGuard } from './sentinel-retired';

type AuthedRequest = { user: { sub: string } };

/**
 * The bodies of these routes, checked by the global ValidationPipe: 400 for a wrong type, a missing field or too much
 * text, and fields that are not named here are dropped.
 */
class ObserveBody {
  @ApiProperty({ required: false, default: 'NIFTY', example: 'NIFTY' })
  @IsOptional() @IsString() @MaxLength(64)
  symbol?: string;

  @ApiProperty({ required: false, description: 'Free-text context for this observation.' })
  @IsOptional() @IsString() @MaxLength(8000)
  context?: string;

  @ApiProperty({
    required: false,
    type: [Object],
    description:
      'Demo/paper bridge. Client-side simulator trades, used for THIS call only and never persisted. ' +
      'A brokerage-linked account omits these — its trades are read from Postgres instead.',
  })
  @IsOptional() @IsArray() @ArrayMaxSize(2000)
  clientTrades?: unknown[];

  @ApiProperty({ required: false, type: [Object], description: 'As `clientTrades`, for open positions.' })
  @IsOptional() @IsArray() @ArrayMaxSize(2000)
  clientPositions?: unknown[];

  @ApiProperty({ required: false, enum: ['auto', 'manual'], default: 'auto' })
  @IsOptional() @IsIn(['auto', 'manual'])
  strategyMode?: 'auto' | 'manual';

  @ApiProperty({ required: false, type: [String], description: 'Strategy ids to focus on when `strategyMode` is manual.' })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(100, { each: true })
  selectedStrategyIds?: string[];

  @ApiProperty({ required: false, deprecated: true, description: 'Singular predecessor of `selectedStrategyIds`.' })
  @IsOptional() @IsString() @MaxLength(100)
  selectedStrategyId?: string;

  @ApiProperty({ required: false, description: 'Override the confidence gate for this call.', example: 0.7 })
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  confidenceThreshold?: number;
}

class ExplainBody {
  @ApiProperty({ example: 'Why did NIFTY reverse at the open?' })
  @IsString() @MinLength(1) @MaxLength(4000)
  question!: string;

  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(8000)
  context?: string;
}

class BrainSearchBody {
  @ApiProperty({ example: 'opening range breakout' })
  @IsString() @MinLength(1) @MaxLength(1000)
  query!: string;

  @ApiProperty({ required: false, description: 'Restrict the search to one memory namespace.' })
  @IsOptional() @IsString() @MaxLength(100)
  namespace?: string;

  @ApiProperty({ required: false, example: 20 })
  @IsOptional() @IsInt() @Min(1) @Max(100)
  limit?: number;
}

class MarketCloseReviewBody {
  @ApiProperty({ required: false, default: 'NIFTY', example: 'NIFTY' })
  @IsOptional() @IsString() @MaxLength(64)
  symbol?: string;
}

class JournalEntryBody {
  @ApiProperty({ description: 'The entry itself.' })
  @IsString() @MinLength(1) @MaxLength(10000)
  content!: string;

  @ApiProperty({ required: false, example: 'calm' })
  @IsOptional() @IsString() @MaxLength(60)
  mood?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true })
  tags?: string[];
}

/**
 * Public Sentinel endpoints. Every route requires the 'sentinel' entitlement,
 * decided by the centralized EntitlementsService (never a hardcoded check),
 * and premium AI requests are metered against the plan's quota.
 */
@ApiTags('Sentinel')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({
  status: 403,
  description:
    'Missing the `sentinel` entitlement, or the plan’s quota is spent. The body carries ' +
    '`capability`, `reason` and the quota state so the client can render an upgrade prompt.',
})
// A rate limit ON TOP OF the entitlement quota, because the two protect
// different things. The quota is a commercial ceiling counted per billing
// period; this is an operational one counted per minute. A plan with a
// 500/day quota still must not be spendable in ten seconds — that is a
// thundering herd against the Sentinel service and the Brain, not a
// billing question.
@Throttle(EXPENSIVE_LIMIT)
// PR D: retired for customers (410) unless SENTINEL_CUSTOMER_SURFACE=on.
@UseGuards(AuthGuard, SentinelRetiredGuard, CapabilityGuard)
@RequiresCapability('sentinel')
@Controller('sentinel')
export class SentinelController {
  constructor(
    private readonly sentinel: SentinelApiService,
    private readonly entitlements: EntitlementsService,
    @Optional() private readonly usage?: AiUsageService,
  ) {}

  @ApiBody({ type: ObserveBody })
  @Post('observe')
  async observe(
    @Req() req: AuthedRequest,
    // `clientTrades` and `clientPositions` are the paper bridge of a browser simulator: used for this call only, never stored.
    @Body() body: ObserveBody,
  ) {
    const result = await this.sentinel.observe(
      req.user.sub,
      body?.symbol,
      body?.context,
      { clientTrades: body?.clientTrades, clientPositions: body?.clientPositions },
      {
        strategyMode: body?.strategyMode,
        selectedStrategyIds: body?.selectedStrategyIds,
        selectedStrategyId: body?.selectedStrategyId,
        confidenceThreshold: body?.confidenceThreshold,
      },
    );
    await this.entitlements.recordUsage(req.user.sub, 'sentinel_requests');
    return result;
  }

  /** Phase 3 — the educational strategy registry driving the strategy selector. */
  @Get('strategies/registry')
  strategyRegistry(@Query('exposed') exposed?: string) {
    return this.sentinel.strategyRegistry(exposed === undefined ? true : exposed === 'true');
  }

  @ApiBody({ type: ExplainBody })
  @Post('explain')
  async explain(@Req() req: AuthedRequest, @Body() body: ExplainBody) {
    // Shares the one daily AI allowance with Tara and Research (owner
    // decision D6). Only an answer a model produced (`live`) is counted;
    // Sentinel does not report token counts for it.
    const reservation = this.usage ? await this.usage.reserve(req.user.sub, 'sentinel_explain') : null;
    let modelCalled = false;
    try {
      const result = await this.sentinel.explain(req.user.sub, body.question, body?.context);
      modelCalled = Boolean((result as { live?: unknown } | null)?.live);
      await this.entitlements.recordUsage(req.user.sub, 'ai_requests');
      return result;
    } finally {
      if (reservation) await this.usage!.settle(reservation, { tokens: 0, modelCalled });
    }
  }

  /** Knowledge Center — query surface over the Brain's accumulated memory. */
  @ApiBody({ type: BrainSearchBody })
  @Post('brain/search')
  async brainSearch(@Req() req: AuthedRequest, @Body() body: BrainSearchBody) {
    const result = await this.sentinel.brainSearch(req.user.sub, body.query, body.namespace, body.limit);
    await this.entitlements.recordUsage(req.user.sub, 'ai_requests');
    return result;
  }

  /** Strategy Intelligence Framework — cross-symbol historical base rate for a pattern. */
  @Get('brain/strategy')
  async brainStrategy(@Query('pattern') pattern: string) {
    return this.sentinel.brainStrategy(pattern);
  }

  @Get('observations')
  observations(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    return this.sentinel.observations(req.user.sub, limit ? Number(limit) : 50);
  }

  /**
   * Module 8 — the running session narrative. `since` returns only entries
   * after that ISO timestamp, so a polling client appends rather than
   * re-rendering the whole session.
   */
  @Get('timeline')
  timeline(@Req() req: AuthedRequest, @Query('symbol') symbol?: string, @Query('since') since?: string) {
    return this.sentinel.timeline(req.user.sub, symbol ?? 'NIFTY', since);
  }

  /** Module 2 — the strategy handbook Sentinel is currently monitoring. */
  @Get('strategies')
  strategies() {
    return this.sentinel.strategies();
  }

  /** Module 11 — end-of-day review of the session Sentinel narrated. */
  @ApiBody({ type: MarketCloseReviewBody, required: false })
  @Post('market-close/review')
  marketCloseReview(@Req() req: AuthedRequest, @Body() body: MarketCloseReviewBody) {
    return this.sentinel.marketCloseReview(req.user.sub, body?.symbol ?? 'NIFTY');
  }

  @Get('session-summary')
  sessionSummary(@Req() req: AuthedRequest) {
    return this.sentinel.sessionSummary(req.user.sub);
  }

  @Get('journal')
  journal(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    return this.sentinel.listJournal(req.user.sub, limit ? Number(limit) : 50);
  }

  @ApiBody({ type: JournalEntryBody })
  @Post('journal')
  addJournal(@Req() req: AuthedRequest, @Body() body: JournalEntryBody) {
    return this.sentinel.addJournal(req.user.sub, body);
  }
}
