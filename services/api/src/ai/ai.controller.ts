import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { AiQuotaExceededException } from '../ai-usage/ai-quota.exception';
import { AuthGuard } from '../auth/auth.guard';
import { EXPENSIVE_LIMIT } from '../common/throttling';
import { SECURITY } from '../swagger/swagger.setup';
import { ConversationService } from './conversation/conversation.service';
import { OrchestratorService, type PageContext } from './orchestrator/orchestrator.service';
import { PersonaService } from './persona/persona.service';
import { SUGGESTED_NAMES, validatePersonaName } from './persona/persona-name.filter';

type AuthedRequest = {
  user: { sub: string; email?: string };
  on?(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
};
type SseResponse = {
  writableEnded?: boolean;
  destroyed?: boolean;
  setHeader(name: string, value: string): void;
  flushHeaders?(): void;
  write(chunk: string): unknown;
  end(): unknown;
};

/** Documentation models only — the handlers keep their inline types. */
class AskBody {
  @ApiProperty({ example: 'What is NIFTY doing today?' })
  @IsString() @MaxLength(4000)
  text!: string;

  @ApiProperty({ required: false, enum: ['text', 'voice'], example: 'voice' })
  @IsOptional() @IsIn(['text', 'voice'])
  inputMode?: 'text' | 'voice';

  @ApiProperty({
    required: false,
    description: 'What the user is looking at, so deictic questions ("explain this") resolve.',
    example: { route: '/trade', symbol: 'NIFTY', timeframe: '15m', indicators: ['EMA20', 'VWAP'] },
  })
  @IsOptional() @IsObject()
  pageContext?: PageContext;
}

class PersonaBody {
  @ApiProperty({ example: 'Nova', maxLength: 24 })
  @IsString() @MaxLength(200)
  name!: string;
}

/**
 * The assistant's HTTP surface.
 *
 * Everything except `/ai/persona/validate` and `/ai/persona/suggestions`
 * requires a bearer token. Those two are deliberately public because the
 * naming moment happens on the landing page BEFORE an account exists
 * (`AI-PERSONA.md` §2) — they read nothing and write nothing, so being
 * unauthenticated costs no user data.
 */
@ApiTags('StartOva AI')
@Controller('ai')
export class AiController {
  private readonly log = new Logger(AiController.name);

  constructor(
    private readonly persona: PersonaService,
    private readonly conversations: ConversationService,
    private readonly orchestrator: OrchestratorService,
  ) {}

  // ------------------------------------------------------------------ persona

  @Get('persona/suggestions')
  @ApiOperation({ summary: 'House-invented name suggestions for the pre-signup naming moment.' })
  suggestions() {
    return { suggestions: SUGGESTED_NAMES };
  }

  @Post('persona/validate')
  @ApiOperation({
    summary: 'Validate a proposed name before signup.',
    description:
      'Stateless. The landing page calls this so a user is not told their name was rejected only after creating an account. This is a convenience, not the enforcement point — the same filter runs again on every write.',
  })
  @ApiBody({ type: PersonaBody })
  validate(@Body() body: PersonaBody) {
    const check = validatePersonaName(body?.name);
    return check.ok
      ? { ok: true, name: check.name }
      : { ok: false, ruleId: check.ruleId, message: check.message };
  }

  @Get('persona')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  getPersona(@Req() req: AuthedRequest) {
    return this.persona.get(req.user.sub);
  }

  @Put('persona')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiBody({ type: PersonaBody })
  setPersona(@Req() req: AuthedRequest, @Body() body: PersonaBody) {
    return this.persona.set(req.user.sub, body?.name);
  }

  // ---------------------------------------------------------------- assistant

  @Post('ask')
  @Throttle(EXPENSIVE_LIMIT)
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiOperation({
    summary: 'Ask the assistant.',
    description:
      'Runs the full pipeline: understand, route, gather data, reason, compliance-gate, respond. Every response has passed the server-side advice boundary — including responses to requests that arrive here directly rather than through the UI.',
  })
  @ApiBody({ type: AskBody })
  async ask(@Req() req: AuthedRequest, @Body() body: AskBody) {
    const text = body?.text;
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new BadRequestException('text is required');
    }
    if (text.length > 4000) {
      throw new BadRequestException('text is too long (max 4000 characters)');
    }
    const inputMode = body?.inputMode === 'voice' ? 'voice' : 'text';

    return this.orchestrator.ask({
      userId: req.user.sub,
      text,
      inputMode,
      pageContext: sanitizePageContext(body?.pageContext),
    });
  }

  @Post('chat')
  @Throttle(EXPENSIVE_LIMIT)
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiOperation({
    summary: 'Conversational streaming endpoint for Tara (SSE).',
    description:
      'Runs the same OrchestratorService pipeline as /ai/ask — persistent AiConversation/AiMessage memory, deduplicated history, market evidence, provider failover, and ComplianceGate. Streams text chunks ONLY after ComplianceGate passes so no unchecked token ever reaches the browser.',
  })
  @ApiBody({ type: AskBody })
  async chat(
    @Req() req: AuthedRequest,
    @Res() res: SseResponse,
    @Body() body: AskBody,
  ) {
    const text = body?.text;
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new BadRequestException('text is required');
    }
    if (text.length > 4000) {
      throw new BadRequestException('text is too long (max 4000 characters)');
    }
    const inputMode = body?.inputMode === 'voice' ? 'voice' : 'text';

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    const onClose = () => {
      clientClosed = true;
    };
    req.on?.('close', onClose);

    const sendEvent = (event: string, data: unknown) => {
      if (clientClosed || res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await this.orchestrator.ask({
        userId: req.user.sub,
        text,
        inputMode,
        pageContext: sanitizePageContext(body?.pageContext),
      });

      if (clientClosed || res.writableEnded || res.destroyed) return;

      // Strip internal error detail if ComplianceGate ever failed closed.
      const { error: _internalErr, ...safeCompliance } = result.compliance;
      const safeResult = { ...result, compliance: safeCompliance };

      sendEvent('meta', {
        conversationId: safeResult.conversationId,
        intent: safeResult.intent,
        specialist: safeResult.specialist,
        provenance: safeResult.provenance ?? null,
        toolTraces: safeResult.toolTraces ?? [],
        requestedActions: safeResult.requestedActions ?? [],
        research: safeResult.research ?? null,
        degraded: Boolean(safeResult.degraded),
        disclaimer: Boolean(safeResult.disclaimer),
      });

      for (const delta of chunkReply(safeResult.reply)) {
        if (clientClosed || res.writableEnded || res.destroyed) break;
        sendEvent('token', { delta });
      }

      sendEvent('done', safeResult);
    } catch (err) {
      if (err instanceof AiQuotaExceededException) {
        // Headers are already on the wire, so the 429 travels as an event
        // carrying the same body `/ai/ask` returns.
        sendEvent('error', err.getResponse());
        return;
      }
      this.log.error(
        `SSE chat failed for user ${req.user.sub}: ${err instanceof Error ? err.message : String(err)}`,
      );
      sendEvent('error', {
        message: 'Unable to process chat request right now.',
      });
    } finally {
      req.off?.('close', onClose);
      if (!res.writableEnded) res.end();
    }
  }

  // ------------------------------------------------------------- conversation

  @Get('conversation')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiOperation({ summary: "Today's thread, for restore on load. Null when the user hasn't spoken yet." })
  restore(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    return this.conversations.restore(req.user.sub, clampLimit(limit, 50, 200));
  }

  @Get('conversations')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiOperation({ summary: 'Archived threads, newest first.' })
  history(@Req() req: AuthedRequest, @Query('take') take?: string, @Query('skip') skip?: string) {
    return this.conversations.history(req.user.sub, clampLimit(take, 30, 100), clampLimit(skip, 0, 10_000));
  }

  @Get('conversations/:id/messages')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  async messages(@Req() req: AuthedRequest, @Param('id') id: string, @Query('take') take?: string) {
    const messages = await this.conversations.messagesOf(req.user.sub, id, clampLimit(take, 200, 500));
    // Null means "not yours or not found" — deliberately indistinguishable, so
    // this cannot be used to discover which conversation ids exist.
    if (messages === null) return { messages: [] };
    return { messages };
  }
}

function chunkReply(text: string, maxChars = 48): string[] {
  if (!text) return [];
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + maxChars);
    if (end < text.length) {
      const ws = text.lastIndexOf(' ', end);
      if (ws > i + 12) end = ws + 1;
    }
    chunks.push(text.slice(i, end));
    i = end;
  }
  return chunks;
}

function clampLimit(raw: string | undefined, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(Math.floor(n), max);
}

/**
 * Page context arrives from the browser and is echoed into a model prompt, so
 * it is shaped and length-capped here rather than trusted. Unknown keys are
 * dropped: the prompt should never carry a field the server does not
 * understand.
 */
function sanitizePageContext(raw: unknown): PageContext | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max = 64) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

  const rawSymbol = str(r.symbol, 24);
  const symbol = rawSymbol && /^[A-Z0-9&_-]{1,24}$/i.test(rawSymbol) ? rawSymbol.toUpperCase() : undefined;

  const indicators = Array.isArray(r.indicators)
    ? r.indicators
        .filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
        .map((i) => i.trim().slice(0, 32))
        .slice(0, 12)
    : undefined;

  const ctx: PageContext = {
    route: str(r.route, 128),
    symbol,
    timeframe: str(r.timeframe, 16),
    panel: str(r.panel, 48),
    ...(indicators?.length ? { indicators } : {}),
  };

  return Object.values(ctx).some((v) => v !== undefined) ? ctx : undefined;
}
