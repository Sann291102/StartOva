import { Controller, Get, Param, ParseUUIDPipe, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { brainKey, intentKey } from './setup-record';
import { SetupsService } from './setups.service';

/**
 * The setup behind an agent's paper trade, for the chart. Read-only. An order or
 * position is found only on the caller's own account (from the verified session);
 * the last two routes read any agent's trade and answer admin accounts alone.
 */
@ApiTags('Trading')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 401, description: 'No valid access token.' })
@ApiResponse({ status: 404, description: 'Not on this account.' })
@UseGuards(AuthGuard)
@Controller('setups')
export class SetupsController {
  constructor(private readonly setups: SetupsService) {}

  @Get('order/:id')
  @ApiParam({ name: 'id', description: 'One of your own orders, entry or exit.' })
  order(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.setups.ofOrder(req.user.sub, id);
  }

  @Get('position/:id')
  @ApiParam({ name: 'id', description: 'One of your own open positions.' })
  position(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.setups.ofPosition(req.user.sub, id);
  }

  @Get('intent/:id')
  @ApiParam({ name: 'id', description: 'A decision of an agent. Admin accounts only.' })
  intent(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.setups.ofTrade(req.user.sub, intentKey(id));
  }

  @Get('brain/:id')
  @ApiParam({ name: 'id', description: 'A trade of the Intelligence Trading Agent. Admin accounts only.' })
  brain(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.setups.ofTrade(req.user.sub, brainKey(id));
  }
}
