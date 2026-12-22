import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { AiUsageService } from './ai-usage.service';

type AuthedRequest = { user: { sub: string } };

/** The signed-in user's own AI allowance for today. Reads only; spends nothing. */
@ApiTags('StartOva AI')
@Controller('ai')
export class AiUsageController {
  constructor(private readonly usage: AiUsageService) {}

  @Get('usage')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  @ApiOperation({
    summary: "Today's AI allowance: requests and tokens used, limits, and when it resets (midnight India time).",
  })
  get(@Req() req: AuthedRequest) {
    return this.usage.usage(req.user.sub);
  }
}
