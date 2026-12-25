import { BadRequestException, Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SYMBOL_RE } from '../markets/watchlists.service';
import { SECURITY } from '../swagger/swagger.setup';
import { CompanyEventsService } from './company-events.service';
import { DailyHistoryService } from './daily-history.service';

@ApiTags('Markets')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('markets')
export class DailyHistoryController {
  constructor(private readonly history: DailyHistoryService, private readonly events: CompanyEventsService) {}

  /** What the stored daily candles say about each stock: earlier closes, 52 weeks, averages, RSI, usual volume, 30 closes. */
  @Get('daily')
  daily() {
    return this.history.forScreens();
  }

  /** Board meetings and news of one stock with their days, for the time line of its chart. */
  @Get('events/:symbol')
  eventsOf(@Param('symbol') symbol: string) {
    const name = symbol.trim().toUpperCase();
    if (!SYMBOL_RE.test(name)) throw new BadRequestException('symbol is not a symbol');
    return this.events.of(name);
  }
}
