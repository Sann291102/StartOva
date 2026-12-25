import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MAX_ITEMS, SYMBOL_RE } from './watchlists.service';

/** Letters, figures and ordinary signs on one line. */
const NAME_RE = /^[^\p{C}<>]+$/u;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

export class NameDto {
  @ApiProperty({ example: 'Metals', maxLength: 40 })
  @Transform(trimmed)
  @IsString()
  @Length(1, 40)
  @Matches(NAME_RE, { message: 'name may hold letters, figures and ordinary signs' })
  name!: string;
}

export class ItemDto {
  @ApiProperty({ example: 'RELIANCE' })
  @Transform(upper)
  @Matches(SYMBOL_RE, { message: 'symbol is not a symbol' })
  symbol!: string;

  @ApiPropertyOptional({ example: 'Reliance Industries' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(NAME_RE)
  name?: string;

  @ApiPropertyOptional({ description: 'Only for an option contract.', example: '24000 CE 30 Dec 2026' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9 .-]{1,40}$/, { message: 'contract is not a contract' })
  contract?: string;
}

export class ItemsDto {
  @ApiProperty({ type: [ItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ItemDto)
  items!: ItemDto[];
}

export class ItemIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @IsUUID('all', { each: true })
  itemIds!: string[];
}

export class MoveDto extends ItemIdsDto {
  @ApiProperty({ description: 'The list they go to.' })
  @IsUUID()
  to!: string;
}

const Bound = (min: number, max: number): PropertyDecorator => (target, key) => {
  for (const d of [ApiPropertyOptional({ type: Number, minimum: min, maximum: max }), IsOptional(), IsNumber({ allowNaN: false, allowInfinity: false }), Min(min), Max(max)]) d(target, key);
};

/** The whole list of conditions. There is no free text that could become a query. */
export class ScanDto {
  @ApiPropertyOptional({ example: 'Metals' })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  sector?: string;

  @Bound(0, 10_000_000) priceMin?: number;
  @Bound(0, 10_000_000) priceMax?: number;
  @Bound(-100, 1000) changeMin?: number;
  @Bound(-100, 1000) changeMax?: number;
  @Bound(0, 10_000_000) valueMin?: number;
  @Bound(0, 10_000_000) valueMax?: number;
  @Bound(-100, 1000) gapMin?: number;
  @Bound(-100, 1000) gapMax?: number;
  @Bound(0, 100) rangeMin?: number;
  @Bound(0, 100) rangeMax?: number;
  @Bound(0, 100) rsiMin?: number;
  @Bound(0, 100) rsiMax?: number;
  @Bound(0, 100) fromHighMax?: number;
  @Bound(0, 10_000) fromLowMax?: number;
  @Bound(0, 1000) volumeTimesMin?: number;

  @ApiPropertyOptional({ enum: ['above', 'below'], description: 'The price against its average of 50 sessions.' })
  @IsOptional()
  @IsIn(['above', 'below'])
  average50?: 'above' | 'below';

  @ApiPropertyOptional({ enum: ['above', 'below'], description: 'The price against its average of 200 sessions.' })
  @IsOptional()
  @IsIn(['above', 'below'])
  average200?: 'above' | 'below';

  @ApiPropertyOptional({ description: 'Only stocks of this watchlist of yours.' })
  @IsOptional()
  @IsUUID()
  listId?: string;
}

export class SaveScanDto extends NameDto {
  @ApiProperty({ type: ScanDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ScanDto)
  conditions!: ScanDto;
}
