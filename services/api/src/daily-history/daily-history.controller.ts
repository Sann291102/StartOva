import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { DailyHistoryService } from './daily-history.service';

@ApiTags('Markets')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('markets')
export class DailyHistoryController {
  constructor(private readonly history: DailyHistoryService) {}

  /** What the stored daily candles say about each stock: earlier closes, 52 weeks, averages, RSI, usual volume, 30 closes. */
  @Get('daily')
  daily() {
    return this.history.forScreens();
  }
}
