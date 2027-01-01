import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { SECURITY } from '../swagger/swagger.setup';
import { JournalService } from './journal.service';

class JournalBody {
  @ApiProperty({ minLength: 1, maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  mood?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  tags?: string[];
}

@ApiTags('Journal')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('journal')
export class JournalController {
  constructor(private readonly journal: JournalService) {}

  @Get()
  list(@Req() req: { user: { sub: string } }, @Query('limit') limit?: string) {
    const n = Number(limit);
    return this.journal.list(req.user.sub, Number.isFinite(n) ? n : 50);
  }

  @Post()
  add(@Req() req: { user: { sub: string } }, @Body() body: JournalBody) {
    return this.journal.add(req.user.sub, body);
  }

  @Patch(':id')
  update(@Req() req: { user: { sub: string } }, @Param('id') id: string, @Body() body: JournalBody) {
    return this.journal.update(req.user.sub, id, body);
  }

  @Delete(':id')
  remove(@Req() req: { user: { sub: string } }, @Param('id') id: string) {
    return this.journal.remove(req.user.sub, id);
  }
}
