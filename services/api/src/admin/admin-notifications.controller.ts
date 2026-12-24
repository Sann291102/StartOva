import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { NotificationService } from '../notification/notification.service';
import { SECURITY } from '../swagger/swagger.setup';
import { AdminAccessGuard } from './admin-access.guard';
import { NoReason, Right } from './operator/operator-rights';

class BroadcastAnnouncementDto {
  @ApiProperty({ maxLength: 160 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body!: string;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;

  @ApiProperty({ format: 'uuid', description: 'One number per announcement. The same number again reaches only who did not get it.' })
  @IsUUID()
  sendId!: string;
}

@ApiTags('Admin')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AdminAccessGuard)
@Right('messages')
@Controller('admin/notifications')
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationService) {}

  /** Read-only: who a broadcast would reach, shown to the operator before they confirm it. */
  @Get('broadcast/recipients')
  broadcastRecipients() {
    return this.notifications.broadcastRecipients();
  }

  @Post('broadcast')
  broadcast(@Body() dto: BroadcastAnnouncementDto, @Req() req: { user?: { sub?: string } }) {
    return this.notifications.broadcastAnnouncement({
      title: dto.title,
      body: dto.body,
      sendEmail: Boolean(dto.sendEmail),
      actorId: req.user?.sub,
      dedupeKey: `announcement:${dto.sendId}`,
    });
  }

  @Right('accounts')
  @NoReason()
  @Post('cleanup')
  cleanup() {
    return this.notifications.cleanupOldRecords();
  }
}
