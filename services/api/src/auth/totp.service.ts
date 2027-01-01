import { BadRequestException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { decryptCredential, encryptCredential, CredentialCryptoError } from '@startova/database';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { generateTotpSecret, recoveryCodes, totpMatches, totpUri } from './totp';

const PROVIDER = 'totp';

@Injectable()
export class TotpService {
  constructor(private readonly prisma: PrismaService) {}

  async status(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { totpEnabledAt: true, totpPendingSecretEnc: true },
    });
    return { enabled: !!user?.totpEnabledAt, pending: !!user?.totpPendingSecretEnc && !user.totpEnabledAt };
  }

  async begin(userId: string, email: string) {
    this.requireKeyring();
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } });
    if (user?.totpEnabledAt) throw new BadRequestException('Two-factor authentication is already on.');
    const secret = generateTotpSecret();
    const totpPendingSecretEnc = encryptCredential(secret, { provider: PROVIDER, userId }).value;
    await this.prisma.user.update({ where: { id: userId }, data: { totpPendingSecretEnc } });
    return { secret, uri: totpUri(secret, email) };
  }

  async confirm(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { totpPendingSecretEnc: true, totpEnabledAt: true },
    });
    if (!user?.totpPendingSecretEnc) throw new BadRequestException('Start two-factor setup first.');
    if (user.totpEnabledAt) throw new BadRequestException('Two-factor authentication is already on.');
    const secret = this.open(user.totpPendingSecretEnc, userId);
    if (!totpMatches(secret, code)) throw new UnauthorizedException('That code is not valid.');
    const codes = recoveryCodes();
    await this.prisma.$transaction([
      this.prisma.totpRecoveryCode.deleteMany({ where: { userId } }),
      this.prisma.totpRecoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hash(c) })) }),
      this.prisma.user.update({
        where: { id: userId },
        data: { totpSecretEnc: user.totpPendingSecretEnc, totpPendingSecretEnc: null, totpEnabledAt: new Date() },
      }),
    ]);
    return { enabled: true, recoveryCodes: codes };
  }

  async disable(userId: string, code: string) {
    if (!(await this.verifyLogin(userId, code))) throw new UnauthorizedException('That code is not valid.');
    await this.prisma.$transaction([
      this.prisma.totpRecoveryCode.deleteMany({ where: { userId } }),
      this.prisma.user.update({
        where: { id: userId },
        data: { totpSecretEnc: null, totpPendingSecretEnc: null, totpEnabledAt: null },
      }),
    ]);
    return { enabled: false };
  }

  async verifyLogin(userId: string, code: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { totpSecretEnc: true, totpEnabledAt: true },
    });
    if (!user?.totpEnabledAt || !user.totpSecretEnc) return false;
    const trimmed = code.replace(/\s+/g, '');
    if (totpMatches(this.open(user.totpSecretEnc, userId), trimmed)) return true;
    const row = await this.prisma.totpRecoveryCode.findFirst({ where: { userId, codeHash: hash(trimmed.toLowerCase()), usedAt: null } });
    if (!row) return false;
    await this.prisma.totpRecoveryCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    return true;
  }

  private open(envelope: string, userId: string): string {
    const opened = decryptCredential(envelope, { provider: PROVIDER, userId });
    if (opened.kind !== 'decrypted') throw new ServiceUnavailableException('Two-factor secrets cannot be read on this server.');
    return opened.accessToken;
  }

  private requireKeyring() {
    try {
      encryptCredential('probe', { provider: PROVIDER, userId: 'probe' });
    } catch (err) {
      if (err instanceof CredentialCryptoError) {
        throw new ServiceUnavailableException('Two-factor authentication needs credential encryption keys on this server.');
      }
      throw err;
    }
  }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
