import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { PUBLIC_PROXY_LIMIT } from '../common/throttling';
import { isHoliday } from '@startova/market-data';
import { MAX_EVENTS, NseService } from './nse.service';

/**
 * NSE public market data — institutional flow, positioning, breadth.
 *
 * PUBLIC — no AuthGuard, for the same reason `NewsController` is public: this
 * is read-only exchange data with no user scoping and nothing that varies by
 * who is asking. Anyone can read these numbers from nseindia.com directly.
 *
 * Upstream quota is protected by the server-side cache rather than by auth —
 * and here that is load-bearing rather than incidental. NSE is a public
 * exchange with no SLA and no contract with us; the cache is what keeps this
 * platform making a handful of requests an hour instead of one per viewer.
 * Every route below reads through it.
 *
 * There is deliberately NO route that takes a URL, a path or a hostname. The
 * dataset catalogue is the boundary (`nse-datasets.ts`), and the reasoning for
 * that is in its header.
 */
@Throttle(PUBLIC_PROXY_LIMIT)
@ApiTags('NSE')
@Controller('nse')
export class NseController {
  constructor(private readonly nse: NseService) {}

  /**
   * GET /nse/datasets — what can be asked for.
   *
   * Exists so the assistant can discover the catalogue at runtime instead of
   * carrying its own copy of the list, which would drift the first time a
   * dataset is added.
   */
  @Get('datasets')
  datasets() {
    return this.nse.catalogue();
  }

  /** GET /nse/fii-dii — cash-market flow for the last completed session. */
  @Get('fii-dii')
  fiiDii() {
    return this.nse.fiiDiiFlow();
  }

  /** GET /nse/fii-dii/history — sessions StartOva has already stored. */
  @Get('fii-dii/history')
  fiiDiiHistory(@Query('limit') limit?: string) {
    const n = Number(limit);
    return this.nse.fiiDiiHistory(Number.isFinite(n) && n > 0 ? n : 30);
  }

  /** GET /nse/participant-oi — Client/DII/FII/Pro derivatives positioning. */
  @Get('participant-oi')
  participantOi() {
    return this.nse.participantOi();
  }

  /** GET /nse/breadth[?index=NIFTY 50] — advances/declines for one index. */
  @Get('breadth')
  breadth(@Query('index') index?: string) {
    // Trimmed and length-capped, then matched EXACTLY against the index rows
    // NSE returned. It never becomes part of a URL — see `NseService.breadth`.
    const name = (index ?? '').trim().slice(0, 60);
    return this.nse.breadth(name || 'NIFTY 50');
  }

  /** GET /nse/market-status — per-segment open/closed, from the exchange. */
  @Get('market-status')
  marketStatus() {
    return this.nse.marketStatus();
  }

  /**
   * GET /nse/events[?limit=25] — upcoming corporate board meetings. With
   * `from` and `to` (YYYY-MM-DD, at most 45 days) those of that time, and the
   * days in it on which the exchange is closed for a holiday.
   */
  @Get('events')
  async events(@Query('limit') limit?: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (from === undefined && to === undefined) {
      const n = Number(limit);
      return this.nse.eventCalendar(Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 25);
    }
    const [start, end] = [from, to].map((d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN));
    const days = (end! - start!) / 86_400_000;
    if (!(days >= 0 && days <= 45)) throw new BadRequestException('from and to must be days (YYYY-MM-DD), at most 45 days apart.');
    const holidays = Array.from({ length: days + 1 }, (_, i) => new Date(start! + i * 86_400_000).toISOString().slice(0, 10)).filter(isHoliday);
    // The holidays are StartOva's own list, so they stay when the exchange does not answer.
    const answer = await this.nse.eventCalendar(MAX_EVENTS, { from: from!, to: to! }).catch(() => ({ events: null, fetchedAt: null }));
    return { ...answer, holidays };
  }
}
