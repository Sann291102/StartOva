import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiProperty, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { FOOTPRINT_LIMITS } from '@startova/market-data';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { FootprintCollectionService } from '../footprint/footprint-collection.service';
import { CoverageQuery } from '../footprint/footprint.controller';
import { FootprintService } from '../footprint/footprint.service';
import { SECURITY } from '../swagger/swagger.setup';
import { AdminAccessGuard } from './admin-access.guard';
import { REASON_MAX } from './operator/admin-action.interceptor';
import { Right } from './operator/operator-rights';

class WithReason {
  @ApiProperty({ description: 'Why. It is written down with the operator.' })
  @IsString()
  @MaxLength(REASON_MAX)
  reason!: string;
}

export class FootprintSettingsDto extends WithReason {
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() futures?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() options?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() shares?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(FOOTPRINT_LIMITS.indexStrikes[0]) @Max(FOOTPRINT_LIMITS.indexStrikes[1]) indexStrikes?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(FOOTPRINT_LIMITS.indexExpiries[0]) @Max(FOOTPRINT_LIMITS.indexExpiries[1]) indexExpiries?: number;
  @ApiProperty({ required: false }) @IsOptional() @IsInt() @Min(FOOTPRINT_LIMITS.stockStrikes[0]) @Max(FOOTPRINT_LIMITS.stockStrikes[1]) stockStrikes?: number;
}

export class FootprintShareDto extends WithReason {
  @ApiProperty({ example: 'RELIANCE' })
  @IsString()
  @MaxLength(40)
  symbol!: string;
}

/**
 * What the footprint recorder collects: its state for every operator, its settings for
 * the owner alone. A write asks for a reason and is written down (`AdminActionInterceptor`);
 * all are POST, the only write the proxy of the console lets through.
 */
@ApiTags('Admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@Controller('admin/footprint')
@UseGuards(AdminAccessGuard)
export class AdminFootprintController {
  constructor(private readonly collection: FootprintCollectionService, private readonly footprint: FootprintService) {}

  @Get()
  @Right('look')
  overview() {
    return this.collection.overview();
  }

  /** Every contract that is wanted, with its state and, when it is left out, the reason. */
  @Get('instruments')
  @Right('look')
  instruments(@Query() q: CoverageQuery) {
    return this.footprint.coverage(q);
  }

  @Post('settings')
  @HttpCode(200)
  @Right('collect')
  change(@Body() { reason: _reason, ...next }: FootprintSettingsDto) {
    return this.collection.change(next);
  }

  @Post('shares')
  @Right('collect')
  @HttpCode(200)
  add(@Body() { symbol }: FootprintShareDto) {
    return this.collection.addShare(symbol);
  }

  @Post('shares/remove')
  @HttpCode(200)
  @Right('collect')
  remove(@Body() { symbol }: FootprintShareDto) {
    return this.collection.removeShare(symbol);
  }
}
