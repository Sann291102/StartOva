import { Body, Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { AccountStateService, type TokenClaims } from '../common/account-state.service';
import { SECURITY } from '../swagger/swagger.setup';
import { NotificationService, NotificationCategoryType } from './notification.service';

type AuthedRequest = { user: TokenClaims & { exp?: number }; on: (event: string, cb: () => void) => void };
const MAX_STREAMS_PER_PERSON = 8;

type RawResponse = {
  setHeader: (name: string, value: string) => void;
  flushHeaders?: () => void;
  write: (chunk: string) => void;
  end: () => void;
};

/**
 * Only non-privileged categories may be posted by the client itself;
 * `billing`, `announcement`, `sentinel`, and `broker` are server-authored.
 */
const USER_CREATABLE_CATEGORIES: readonly NotificationCategoryType[] = [
  'trade',
  'portfolio',
  'learning',
  'research',
];

export class CreateNotificationDto {
  @ApiProperty({ enum: USER_CREATABLE_CATEGORIES, description: 'Notification category.' })
  @IsIn(USER_CREATABLE_CATEGORIES)
  category!: NotificationCategoryType;

  @ApiProperty({ maxLength: 160 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @ApiProperty({ maxLength: 1000, description: 'Body text.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body!: string;
}

@ApiTags('Notifications')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('notifications')
export class NotificationController {
  /** Open streams per person, of this process alone. */
  private readonly streams = new Map<string, number>();

  constructor(
    private readonly notifications: NotificationService,
    private readonly accounts: AccountStateService,
  ) {}

  /** The caller's notifications, newest first (clamped 1..100). */
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @Get()
  async list(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    const parsed = limit ? Number(limit) : 50;
    return this.notifications.list(req.user.sub, parsed);
  }

  /** Unread badge count for the caller. */
  @Get('unread-count')
  async unreadCount(@Req() req: AuthedRequest) {
    return { count: await this.notifications.unreadCount(req.user.sub) };
  }

  /**
   * Real-time Server-Sent Events stream for new notifications.
   * Authenticated with the standard Authorization Bearer header (consumed via
   * fetch ReadableStream in apps/web so no token ever travels in a URL).
   */
  @Get('stream')
  stream(@Req() req: AuthedRequest, @Res() res: RawResponse) {
    // One per open tab. A tab too many reads its messages every half minute, as it does whenever the stream is away.
    const open = this.streams.get(req.user.sub) ?? 0;
    if (open >= MAX_STREAMS_PER_PERSON) throw new HttpException('Too many open tabs for live messages.', HttpStatus.TOO_MANY_REQUESTS);
    this.streams.set(req.user.sub, open + 1);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const sub = this.notifications.observe(req.user.sub).subscribe((item) => {
      res.write(`event: notification\ndata: ${JSON.stringify(item)}\n\n`);
    });
    // The stream outlives the token it was opened with, so it asks again itself.
    const ping = setInterval(() => {
      void this.accounts.accepts(req.user).then(
        (ok) => (ok && !(req.user.exp && req.user.exp * 1000 < Date.now()) ? res.write(': ping\n\n') : res.end()),
        () => undefined,
      );
    }, 25_000);

    req.on('close', () => {
      clearInterval(ping);
      sub.unsubscribe();
      const left = (this.streams.get(req.user.sub) ?? 1) - 1;
      if (left > 0) this.streams.set(req.user.sub, left);
      else this.streams.delete(req.user.sub);
      res.end();
    });
  }

  /** Raise a notification against the caller's own feed. */
  @Post()
  async create(@Req() req: AuthedRequest, @Body() dto: CreateNotificationDto) {
    return this.notifications.create(req.user.sub, dto);
  }

  /** Mark one notification read. Scoped to the caller — a foreign id is a no-op. */
  @Patch(':id/read')
  async markRead(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.notifications.markRead(req.user.sub, id);
    return { ok: true };
  }

  /** Remove one of the caller's own messages for good. A foreign id answers 404. */
  @HttpCode(204)
  @Delete(':id')
  async remove(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.notifications.remove(req.user.sub, id);
  }

  /** Mark every notification read. */
  @Patch('read-all')
  async markAllRead(@Req() req: AuthedRequest) {
    await this.notifications.markAllRead(req.user.sub);
    return { ok: true };
  }
}
