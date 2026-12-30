import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { OrderSide, OrderStatus, OrderType, OrderValidity, ProductType } from '@prisma/client';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { MAX_ORDER_PRICE, MAX_ORDER_QUANTITY } from './order-limits';
import { OrderKeyDto } from './order-once';
import { OrderService } from './order.service';
import { PositionService } from './position.service';
import { PortfolioService } from './portfolio.service';
import { WalletResetService } from './wallet-reset.service';

/**
 * The `@ApiProperty` decorators below are written by hand rather than inferred.
 *
 * The `@nestjs/swagger` CLI plugin can only apply ONE of its two visitors per
 * file (it dispatches on filename and returns early — see its compiler-plugin
 * source), and every DTO in this codebase lives inside its controller file. The
 * project takes the controller visitor, which turns these docstrings into the
 * summary text on all ~138 operations; the cost is that DTO properties in these
 * files are not auto-derived. That is the better half of the trade, and it also
 * lets the Prisma enums below be documented as real enums — the plugin renders
 * an imported enum type as a bare `object`, which tells a caller nothing about
 * which values an order will actually accept.
 */
class ConvertPositionDto {
  @ApiProperty({ enum: ProductType, description: 'Product type to convert from.' })
  @IsEnum(ProductType)
  from!: ProductType;

  @ApiProperty({ enum: ProductType, description: 'Product type to convert to.' })
  @IsEnum(ProductType)
  to!: ProductType;
}

export class PlaceOrderDto extends OrderKeyDto {
  @ApiProperty({ description: 'Instrument symbol.', example: 'RELIANCE' })
  @IsString()
  symbol!: string;

  @ApiProperty({ enum: OrderSide })
  @IsEnum(OrderSide)
  side!: OrderSide;

  @ApiProperty({ enum: OrderType, description: 'MARKET, LIMIT, SL or SL_M. Decides which prices below are required.' })
  @IsEnum(OrderType)
  type!: OrderType;

  @ApiProperty({ minimum: 1, description: 'Whole units. Lot sizing is applied server-side.', example: 10 })
  @IsInt()
  @Min(1)
  @Max(MAX_ORDER_QUANTITY)
  quantity!: number;

  @ApiProperty({ enum: ProductType, required: false, default: 'MIS' })
  @IsOptional()
  @IsEnum(ProductType)
  productType?: ProductType;

  @ApiProperty({ enum: OrderValidity, required: false })
  @IsOptional()
  @IsEnum(OrderValidity)
  validity?: OrderValidity;

  /** Required for LIMIT and SL. */
  @ApiProperty({ required: false, minimum: 0.01, description: 'Required for LIMIT and SL.' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_ORDER_PRICE)
  price?: number;

  /** Required for SL and SL_M. */
  @ApiProperty({ required: false, minimum: 0.01, description: 'Required for SL and SL_M.' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_ORDER_PRICE)
  triggerPrice?: number;

  /** The order may only make the position smaller. It restricts the order and never skips a check. */
  @ApiProperty({ required: false, description: 'Refuse (409) unless the order only makes the position smaller.' })
  @IsOptional()
  @IsBoolean()
  reduceOnly?: boolean;

  @ApiProperty({ required: false, description: 'Quantity held as the person saw it, negative for short. Refused (409) when it differs. MARKET only.' })
  @IsOptional()
  @IsInt()
  expectedPosition?: number;

  /**
   * Discipline override, sent only on a retry after the friction prompt.
   * Both are validated by `DisciplineService` (signature, single use,
   * mandatory dwell, reason quality), not here — these decorators only keep
   * `ValidationPipe({ whitelist: true })` from stripping them off the body.
   */
  @ApiProperty({
    required: false,
    description: 'Discipline override, sent only on a retry after the friction prompt. Validated by DisciplineService.',
  })
  @IsOptional()
  @IsString()
  overrideToken?: string;

  @ApiProperty({ required: false, description: 'The trader’s stated reason for overriding their own limit.' })
  @IsOptional()
  @IsString()
  overrideReason?: string;
}

/** The body of closing a position is only the key. */
export class ExitPositionDto extends OrderKeyDto {}

export class ModifyOrderDto {
  @ApiProperty({ required: false, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_ORDER_QUANTITY)
  quantity?: number;

  @ApiProperty({ required: false, minimum: 0.01 })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_ORDER_PRICE)
  price?: number;

  @ApiProperty({ required: false, minimum: 0.01 })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(MAX_ORDER_PRICE)
  triggerPrice?: number;
}

class ResetWalletDto {
  @ApiProperty({ description: 'Must be true: the reset closes everything that is open.' })
  @IsOptional() @IsBoolean()
  confirm?: boolean;
}

/**
 * Paper Trading OMS — Phase 1 (backend foundation). Extends the original
 * market-order-only `sim` routes (see archive/README.md) into a full order
 * lifecycle: MARKET/LIMIT/SL/SL_M placement, modify, cancel, exit, plus the
 * order book / trade book / positions / portfolio reads a trading UI needs.
 * Prices come from the live Dhan bridge (MarketPriceService), not Postgres's
 * simulated Quote table — see that service's docstring for why.
 *
 * Known Phase 1 scope limit: order placement covers indices/stocks/ETFs/
 * commodities only. Option-contract orders (from the Option Chain) are
 * rejected with a clear message (MarketPriceService.getPrice) — wiring that
 * needs the bridge to expose per-leg security ids, a follow-up phase.
 */
@ApiTags('Trading')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('sim')
export class SimController {
  constructor(
    private readonly orderService: OrderService,
    private readonly positionService: PositionService,
    private readonly portfolioService: PortfolioService,
    private readonly walletReset: WalletResetService,
  ) {}

  @Post('orders')
  place(@Req() req: any, @Body() dto: PlaceOrderDto) {
    return this.orderService.placeOrder(req.user.sub, dto);
  }

  /** The order book. `status` accepts a comma-separated list, e.g. `OPEN,PENDING`. */
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Comma-separated OrderStatus filter. Omit for every order.',
    example: 'OPEN,COMPLETE',
  })
  @Get('orders')
  orders(@Req() req: any, @Query('status') status?: string) {
    const filter = status
      ? (status
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean) as OrderStatus[])
      : undefined;
    return this.orderService.orderBook(req.user.sub, filter);
  }

  @Patch('orders/:id')
  modify(@Req() req: any, @Param('id') id: string, @Body() dto: ModifyOrderDto) {
    return this.orderService.modifyOrder(req.user.sub, id, dto);
  }

  @Delete('orders/:id')
  cancel(@Req() req: any, @Param('id') id: string) {
    return this.orderService.cancelOrder(req.user.sub, id);
  }

  /**
   * Resets the paper account to ₹10,00,000 with nothing open. Destructive to the
   * live book (positions closed, resting orders cancelled), so the body must say
   * `{ "confirm": true }` — an accidental bare POST does nothing.
   */
  @Post('wallet/reset')
  resetWallet(@Req() req: any, @Body() body: ResetWalletDto) {
    if (body?.confirm !== true) {
      throw new BadRequestException('Send { "confirm": true } to reset your balance to ₹10,00,000.');
    }
    return this.walletReset.reset(req.user.sub);
  }

  @Get('trades')
  trades(@Req() req: any) {
    return this.orderService.tradeBook(req.user.sub);
  }

  @Get('positions')
  positions(@Req() req: any) {
    return this.positionService.list(req.user.sub);
  }

  // Static segments ('closed', 'exit-all') must be declared before the
  // dynamic ':instrumentId/exit' route below, or Nest/Express would try to
  // match them as an instrumentId instead.
  @Get('positions/closed')
  closedPositions(@Req() req: any) {
    return this.positionService.closed(req.user.sub);
  }

  @Post('positions/exit-all')
  exitAll(@Req() req: any) {
    return this.orderService.exitAll(req.user.sub);
  }

  @Post('positions/:instrumentId/exit')
  @ApiQuery({ name: 'quantity', required: false, type: Number, description: 'Close only so many of it. Omit to close all.' })
  exitOne(
    @Req() req: any,
    @Param('instrumentId') instrumentId: string,
    @Query('productType') productType?: ProductType,
    @Query('quantity', new ParseIntPipe({ optional: true })) quantity?: number,
    @Body() dto?: ExitPositionDto,
  ) {
    return this.orderService.exitPosition(req.user.sub, instrumentId, productType ?? 'MIS', quantity, dto?.idempotencyKey);
  }

  @Get('positions/:instrumentId/convert-preview')
  previewConvert(
    @Req() req: any,
    @Param('instrumentId') instrumentId: string,
    @Query('from') from: ProductType,
    @Query('to') to: ProductType,
  ) {
    return this.positionService.previewConvert(req.user.sub, instrumentId, from, to);
  }

  @Post('positions/:instrumentId/convert')
  convert(@Req() req: any, @Param('instrumentId') instrumentId: string, @Body() dto: ConvertPositionDto) {
    return this.positionService.convert(req.user.sub, instrumentId, dto.from, dto.to);
  }

  @Get('portfolio')
  portfolio(@Req() req: any) {
    return this.portfolioService.summary(req.user.sub);
  }
}
