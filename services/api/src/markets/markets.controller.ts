import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { SectorMapService } from '../workstation/sector-map.service';
import { ItemIdsDto, ItemsDto, MoveDto, NameDto, SaveScanDto, ScanDto } from './markets.dto';
import { ScansService } from './scans.service';
import { WatchlistsService } from './watchlists.service';

type AuthedRequest = { user: { sub: string } };

/** The person's own lists. Every answer is the whole state, so a screen never guesses. */
@ApiTags('Markets')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('watchlists')
export class WatchlistsController {
  constructor(private readonly lists: WatchlistsService) {}

  @Get()
  all(@Req() req: AuthedRequest) {
    return this.lists.all(req.user.sub);
  }

  @Post()
  create(@Req() req: AuthedRequest, @Body() dto: NameDto) {
    return this.lists.create(req.user.sub, dto.name);
  }

  @Patch(':id')
  rename(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NameDto) {
    return this.lists.rename(req.user.sub, id, dto.name);
  }

  @Delete(':id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.lists.remove(req.user.sub, id);
  }

  @Post(':id/items')
  addItems(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemsDto) {
    return this.lists.addItems(req.user.sub, id, dto.items);
  }

  @HttpCode(200)
  @Post(':id/items/remove')
  removeItems(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemIdsDto) {
    return this.lists.removeItems(req.user.sub, id, dto.itemIds);
  }

  @HttpCode(200)
  @Post(':id/items/move')
  moveItems(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    return this.lists.moveItems(req.user.sub, id, dto.itemIds, dto.to);
  }
}

@ApiTags('Markets')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('markets')
export class MarketsController {
  constructor(
    private readonly sectorMap: SectorMapService,
    private readonly scans: ScansService,
  ) {}

  /**
   * Which sector and industry each F&O stock belongs to, and its market value in
   * crore rupees: the weight of the stock in its sector. A classification: no
   * prices and nothing of Intelligence.
   */
  @Get('sectors')
  async sectors() {
    const rows = await this.sectorMap.classes();
    return {
      sectors: Object.fromEntries(rows.map((r) => [r.symbol, r.sector])),
      industries: Object.fromEntries(rows.flatMap((r) => (r.industry ? [[r.symbol, r.industry]] : []))),
      marketCapCr: Object.fromEntries(rows.flatMap((r) => (r.marketCapCr ? [[r.symbol, r.marketCapCr]] : []))),
    };
  }

  @HttpCode(200)
  @Throttle({ route: { limit: 60, ttl: 60_000 } })
  @Post('scan')
  scan(@Req() req: AuthedRequest, @Body() dto: ScanDto) {
    return this.scans.run(req.user.sub, dto);
  }

  @Get('saved-scans')
  saved(@Req() req: AuthedRequest) {
    return this.scans.saved(req.user.sub);
  }

  @Post('saved-scans')
  save(@Req() req: AuthedRequest, @Body() dto: SaveScanDto) {
    return this.scans.save(req.user.sub, dto.name, dto.conditions);
  }

  @Delete('saved-scans/:id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.scans.remove(req.user.sub, id);
  }
}
