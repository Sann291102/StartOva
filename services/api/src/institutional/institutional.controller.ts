import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { AgentsAccessGuard } from '../workstation/agents-access.guard';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { InstitutionalViewService } from './institutional-view.service';

/** The tab "Institutional Traders" inside StartOva Intelligence. Read-only: it can start, stop or change nothing. */
@ApiTags('Intelligence (institutional traders)')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 401, description: 'No valid access token.' })
@ApiResponse({ status: 403, description: 'No Intelligence access, or a plan without the agents (reason in the body).' })
@UseGuards(AuthGuard, IntelligenceAccessGuard, AgentsAccessGuard)
@Controller('institutional')
export class InstitutionalController {
  constructor(private readonly view: InstitutionalViewService) {}

  @Get('overview')
  @ApiOperation({ summary: 'The institutional traders at work: agents, setups of the day and the readings beside them. Prices, paper trades and test numbers for admin accounts only.' })
  overview(@Req() req: { user: { sub: string } }) {
    return this.view.overview(req.user.sub);
  }
}
