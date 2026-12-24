import { Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { AdminAccessGuard } from '../../admin/admin-access.guard';
import { SECURITY } from '../../swagger/swagger.setup';
import { LearningQualityService } from './learning-quality.service';
import { NoReason, Right, type AdminActor } from '../../admin/operator/operator-rights';

class QualityQuery {
  @ApiPropertyOptional({ description: 'Answer window in days (1 to 365).', example: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}

/** Each call samples the question generator: a person's request, never a loop. */
const QUALITY_LIMIT = { route: { ttl: 60_000, limit: 10 } };

/**
 * Learning v2 question quality (Task 4D): per template, how learners did and
 * how the generator does through the quality gate, with one sample question
 * and its answer. Owner and admins only, behind the composed double factor
 * (operator token + admin identity). Read-only aggregates; no learner is named.
 */
@ApiTags('admin')
@ApiSecurity({ [SECURITY.bearer]: [], [SECURITY.adminToken]: [] })
@UseGuards(AdminAccessGuard)
@Right('agents')
@Controller('admin/learning-quality')
export class LearningQualityController {
  constructor(private readonly quality: LearningQualityService) {}

  @Get()
  @Throttle(QUALITY_LIMIT)
  get(@Query() query: QualityQuery) {
    return this.quality.quality(query.days ?? 30);
  }

  @NoReason()
  @Post(':templateId/seen')
  @Throttle({ route: { ttl: 60_000, limit: 30 } })
  seen(@Param('templateId') templateId: string, @Req() req: { adminActor: AdminActor }) {
    return this.quality.markSeen(templateId, req.adminActor);
  }
}
