import { Body, Controller, Delete, Get, HttpCode, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsString, MaxLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { AUTH_LIMIT } from '../common/throttling';
import { SECURITY } from '../swagger/swagger.setup';
import { AVATAR_MAX_BASE64_CHARS, AVATAR_MIMES } from './avatar';
import { AccountService } from './account.service';

type AuthedRequest = { user: { sub: string } };

class AvatarDto {
  @ApiProperty({ enum: AVATAR_MIMES }) @IsString() @IsIn(AVATAR_MIMES as unknown as string[]) mime!: string;
  @ApiProperty({ description: 'Base64 of the picture (no data: prefix), at most 64 KB decoded.' })
  @IsString()
  @MaxLength(AVATAR_MAX_BASE64_CHARS)
  data!: string;
}

/**
 * The customer's own account: identity, subscriptions, add-ons and payments
 * (`GET /account/overview`) and the profile picture. Signed-in only; every
 * read and write is scoped to the user id in the verified token, never to an
 * id from the request. An unverified email can still see its own account.
 */
@ApiTags('Account')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AuthGuard)
@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('overview')
  overview(@Req() req: AuthedRequest) {
    return this.account.overview(req.user.sub);
  }

  @Get('avatar')
  avatar(@Req() req: AuthedRequest) {
    return this.account.getAvatar(req.user.sub);
  }

  @Throttle(AUTH_LIMIT)
  @Put('avatar')
  setAvatar(@Req() req: AuthedRequest, @Body() body: AvatarDto) {
    return this.account.setAvatar(req.user.sub, body.mime, body.data);
  }

  @Throttle(AUTH_LIMIT)
  @Delete('avatar')
  @HttpCode(200)
  deleteAvatar(@Req() req: AuthedRequest) {
    return this.account.deleteAvatar(req.user.sub);
  }
}
