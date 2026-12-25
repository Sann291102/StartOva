import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiBody, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { EXPENSIVE_LIMIT } from '../common/throttling';
import { AiUsageService } from '../ai-usage/ai-usage.service';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { AssistantApiService } from './assistant.service';

type AuthedRequest = { user: { sub: string } };

/**
 * The bodies of these routes, checked by the global ValidationPipe: 400 for a wrong type, a missing field or too much
 * text, and fields that are not named here are dropped.
 */
class InterpretBody {
  @ApiProperty({ example: 'take me to my journal', description: 'What the user said or typed.' })
  @IsString() @MaxLength(20000)
  utterance!: string;

  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Read-only workspace context (active route, selected symbol, visible panels). Never contains credentials or positions.',
  })
  @IsOptional() @IsObject()
  context?: Record<string, unknown>;
}

@ApiTags('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantApiService, private readonly usage: AiUsageService) {}

  /**
   * Natural-language request → an ordered plan of application actions.
   *
   * Reached only when the deterministic resolver in `apps/web` could not
   * understand the request (AI-OPERATING-SYSTEM.md §3), so this is the
   * expensive path by construction and is throttled as such.
   *
   * **Not entitlement-gated.** Deliberate, and worth stating because the
   * neighbouring Sentinel routes are: understanding "open my portfolio" is
   * basic operation of the application the user already paid nothing for, and
   * putting the ability to *navigate by voice* behind a plan would make the
   * accessibility story a paid feature. The runtime it calls cannot reach
   * Sentinel's reasoning, market analysis, or any order path, so there is no
   * premium capability behind this door to protect.
   */
  @ApiBearerAuth(SECURITY.bearer)
  @ApiBody({ type: InterpretBody })
  @ApiResponse({ status: 201, description: 'A validated plan. `steps` may be empty.' })
  @ApiResponse({ status: 503, description: 'The assistant runtime is down or unconfigured.' })
  @Throttle(EXPENSIVE_LIMIT)
  @UseGuards(AuthGuard)
  @Post('interpret')
  async interpret(
    @Req() req: AuthedRequest,
    @Body() body: InterpretBody,
  ) {
    const utterance = typeof body?.utterance === 'string' ? body.utterance.trim() : '';
    if (!utterance) {
      return { goal: '', steps: [], needsAnalysis: false, unsupported: 'Nothing to interpret.', dropped: 0 };
    }
    await this.usage.countPlan(req.user.sub);
    // The context goes into the prompt as it is. The website sends a few hundred characters; more than this is no context.
    const context = JSON.stringify(body.context ?? {}).length <= 8_000 ? body.context : undefined;
    return this.assistant.interpret(req.user.sub, utterance.slice(0, 2000), context);
  }
}
