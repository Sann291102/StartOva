import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { TotpService } from './totp.service';

/**
 * Close an account and remove the rows that belong to that person.
 *
 * Security logs stay, with the user id cleared: a sign-in that happened is
 * still a fact after the account is gone. Execution-profile paper accounts
 * cannot be closed here — they are not a customer's login.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly totp: TotpService,
  ) {}

  async deleteAccount(userId: string, input: { password?: string; totp?: string; confirmEmail: string }) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true, totpEnabledAt: true, totpSecretEnc: true },
    });
    if (!user) throw new UnauthorizedException('Invalid credentials');
    if (input.confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
      throw new BadRequestException('Type the email of this account to confirm.');
    }
    const profiles = await this.prisma.executionProfile.count({ where: { accountUserId: userId } });
    if (profiles > 0) throw new ForbiddenException('This account is used by a paper-execution profile and cannot be closed here.');

    if (user.passwordHash) {
      if (!input.password || !(await bcrypt.compare(input.password, user.passwordHash))) {
        throw new UnauthorizedException('Invalid credentials');
      }
    }
    if (user.totpEnabledAt) {
      if (!input.totp || !(await this.totp.verifyLogin(userId, input.totp))) {
        throw new UnauthorizedException('Invalid credentials');
      }
    } else if (!user.passwordHash && !input.password) {
      // Google- or phone-only: the email confirmation is the proof they typed.
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.executionJournal.deleteMany({ where: { userId } });
      await tx.executionPosition.deleteMany({ where: { userId } });
      await tx.trade.deleteMany({ where: { userId } });
      await tx.order.deleteMany({ where: { userId } });
      await tx.position.deleteMany({ where: { userId } });
      await tx.holding.deleteMany({ where: { userId } });
      await tx.holdingSettlement.deleteMany({ where: { userId } });
      await tx.portfolioSnapshot.deleteMany({ where: { userId } });
      await tx.paperWallet.deleteMany({ where: { userId } });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.userPreference.deleteMany({ where: { userId } });
      await tx.subscription.deleteMany({ where: { userId } });
      await tx.entitlementOverride.deleteMany({ where: { userId } });
      await tx.usageCounter.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.backtest.deleteMany({ where: { userId } });
      await tx.billingOrder.deleteMany({ where: { userId } });
      await tx.learningAnswer.deleteMany({ where: { userId } });
      await tx.userStrategy.deleteMany({ where: { userId } });
      const watches = await tx.watchSession.findMany({ where: { userId }, select: { id: true } });
      if (watches.length > 0) await tx.watchObservation.deleteMany({ where: { watchSessionId: { in: watches.map((w) => w.id) } } });
      await tx.watchSession.deleteMany({ where: { userId } });
      await tx.intelligencePin.deleteMany({ where: { userId } });
      await tx.memoryRecord.deleteMany({ where: { userId } });
      await tx.sentinelObservation.deleteMany({ where: { userId } });
      await tx.agentRun.updateMany({ where: { userId }, data: { userId: null } });
      await tx.auditEvent.updateMany({ where: { userId }, data: { userId: null } });
      await tx.user.delete({ where: { id: userId } });
    });
    return { ok: true };
  }
}
