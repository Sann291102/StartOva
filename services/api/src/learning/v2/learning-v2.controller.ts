import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AuthGuard } from '../../auth/auth.guard';
import { EXPENSIVE_LIMIT } from '../../common/throttling';
import { SECURITY } from '../../swagger/swagger.setup';
import { LearningV2Service } from './learning-v2.service';

type AuthedRequest = { user: { sub: string; email?: string } };

/** Lesson ids are short kebab-case slugs from the in-repo curriculum. */
const LESSON_ID = /^[a-z0-9-]{1,60}$/;

class AnswerDto {
  @ApiProperty({ description: 'Question position within the attempt.', example: 0 })
  @IsInt()
  @Min(0)
  @Max(20)
  position!: number;

  @ApiPropertyOptional({ description: 'Option letter, for multiple-choice, true/false and chart questions.', example: 'B' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-F]$/)
  choice?: string;

  @ApiPropertyOptional({ description: 'The number, for numeric questions.', example: 12.5 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1e9)
  @Max(1e9)
  value?: number;

  @ApiPropertyOptional({ description: 'Item ids in the chosen order, for ordering questions.', example: ['i2', 'i1', 'i4', 'i3'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(8, { each: true })
  order?: string[];
}

function lessonIdOf(id: string): string {
  // Unknown or malformed ids fall through to the service's 404.
  return LESSON_ID.test(id ?? '') ? id : '__invalid__';
}

/** Generating a quiz is cheap CPU, but each one is a stored row: keep it well bounded. */
const QUIZ_START_LIMIT = EXPENSIVE_LIMIT;
const ANSWER_LIMIT = { route: { ttl: 60_000, limit: 120 } };

/**
 * Learning v2 (Task 4): structured lessons with stated objectives, adaptive
 * quizzes graded on the server, and analytics from real answers.
 *
 * Every route is signed-in only and scoped to the user id in the verified
 * token. Access to intermediate and advanced lessons is decided per lesson in
 * the service (403 with an upgrade payload); attempts belong to their owner
 * (another learner's attempt id answers 404). Answers and explanations are
 * never sent before the learner answers.
 */
@ApiTags('Learning')
@ApiBearerAuth(SECURITY.bearer)
@ApiResponse({ status: 403, description: 'The lesson is in a premium track and the caller has neither Learning Pro nor learning-admin rights.' })
@UseGuards(AuthGuard)
@Controller('learning/v2')
export class LearningV2Controller {
  constructor(private readonly v2: LearningV2Service) {}

  private viewer(req: AuthedRequest) {
    return { userId: req.user.sub, email: req.user.email };
  }

  /** Tracks, lessons, lock state and per-lesson status. */
  @Get('paths')
  paths(@Req() req: AuthedRequest) {
    return this.v2.paths(this.viewer(req));
  }

  /** One lesson with its sections and synthetic illustrations. */
  @Get('lessons/:id')
  lesson(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.v2.lesson(this.viewer(req), lessonIdOf(id));
  }

  /** Real past candles that show the lesson's idea (labelled historical), or why there are none. */
  @Get('lessons/:id/examples')
  examples(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.v2.examples(this.viewer(req), lessonIdOf(id));
  }

  @Post('lessons/:id/complete')
  @HttpCode(200)
  complete(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.v2.completeLesson(this.viewer(req), lessonIdOf(id));
  }

  /** Start a new adaptive quiz attempt on a lesson. */
  @Post('lessons/:id/quiz')
  @Throttle(QUIZ_START_LIMIT)
  startQuiz(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.v2.startQuiz(this.viewer(req), lessonIdOf(id));
  }

  /** Resume an attempt: questions (without answers) and the feedback already given. */
  @Get('quiz/:attemptId')
  attempt(@Req() req: AuthedRequest, @Param('attemptId', new ParseUUIDPipe()) attemptId: string) {
    return this.v2.getAttempt(this.viewer(req), attemptId);
  }

  /** Grade one answer, once. */
  @Post('quiz/:attemptId/answer')
  @HttpCode(200)
  @Throttle(ANSWER_LIMIT)
  answer(@Req() req: AuthedRequest, @Param('attemptId', new ParseUUIDPipe()) attemptId: string, @Body() body: AnswerDto) {
    return this.v2.answer(this.viewer(req), attemptId, body.position, { choice: body.choice, value: body.value, order: body.order });
  }

  @Post('quiz/:attemptId/finish')
  @HttpCode(200)
  finish(@Req() req: AuthedRequest, @Param('attemptId', new ParseUUIDPipe()) attemptId: string) {
    return this.v2.finish(this.viewer(req), attemptId);
  }

  /** Attempts, accuracy, strong and weak concepts, progress and recommended next lessons. */
  @Get('analytics')
  analytics(@Req() req: AuthedRequest) {
    return this.v2.analytics(this.viewer(req));
  }
}
