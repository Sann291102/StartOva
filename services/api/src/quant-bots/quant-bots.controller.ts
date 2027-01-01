import { Body, CanActivate, Controller, Get, Injectable, NotFoundException, Param, ParseEnumPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { KINDS, quantBotsOn, type Kind } from './quant-bots';
import { QuantBotsService } from './quant-bots.service';

const KIND = new ParseEnumPipe(Object.fromEntries(KINDS.map((k) => [k, k])) as Record<Kind, Kind>);
const WRITE_LIMIT = { route: { ttl: 60_000, limit: 20 } };
type Person = { user: { sub: string } };

class TurnDto {
  @ApiProperty({ description: 'true: the bot may open paper trades. false: it opens nothing new.' })
  @IsBoolean()
  on!: boolean;
}

/** Switched off, there is nothing here, for everybody. */
@Injectable()
export class QuantBotsSwitch implements CanActivate {
  canActivate(): boolean {
    if (!quantBotsOn()) throw new NotFoundException();
    return true;
  }
}

/** The person's own Quant bots. Paper only, and only their own account: the id comes from the sign-in. */
@ApiTags('Quant bots')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(QuantBotsSwitch, AuthGuard)
@Controller('quant-bots')
export class QuantBotsController {
  constructor(private readonly bots: QuantBotsService) {}

  @Get()
  view(@Req() req: Person) { return this.bots.view(req.user.sub); }

  @Put(':kind')
  @Throttle(WRITE_LIMIT)
  turn(@Req() req: Person, @Param('kind', KIND) kind: Kind, @Body() body: TurnDto) { return this.bots.turn(req.user.sub, kind, body.on); }

  @Post(':kind/close')
  @Throttle(WRITE_LIMIT)
  close(@Req() req: Person, @Param('kind', KIND) kind: Kind) { return this.bots.end(req.user.sub, kind); }
}
