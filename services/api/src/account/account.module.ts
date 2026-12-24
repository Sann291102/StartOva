import { Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

/**
 * Profile: identity, account status, subscriptions, add-ons and payment
 * history, read from the billing and entitlement rows. It adds no payment
 * path: buying and renewing stay in checkout, and cancel/resume stay on
 * `/checkout/subscriptions/:id/*`. PrismaModule and EntitlementsModule are
 * global.
 */
@Module({
  controllers: [AccountController],
  providers: [AccountService],
  // The console shows a customer's plans by the same rule their own page does.
  exports: [AccountService],
})
export class AccountModule {}
