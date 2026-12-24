import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, IsUUID, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { StripeGateway } from '../billing/stripe.gateway';
import { StripeWebhookService } from '../billing/stripe-webhook.service';
import { billingAudit } from '../billing/billing-audit';
import { toClientError } from '../billing/stripe-errors';
import { SECURITY } from '../swagger/swagger.setup';
import { AdminAccessGuard } from './admin-access.guard';
import { NoReason, Right } from './operator/operator-rights';

class RefundDto {
  @ApiProperty({ required: false, description: 'Optional partial refund in minor units (cents/paise). Omit for full refund.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  amountMinor?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiProperty({ format: 'uuid', description: 'One number per decision to refund. The same number again is the same refund, never a second one.' })
  @IsUUID()
  attemptId!: string;
}

/**
 * Operator billing operations: order ledger, Stripe webhook event inspection &
 * safe retry, and operator-issued refunds.
 */
@ApiTags('Admin')
@ApiBearerAuth(SECURITY.bearer)
@UseGuards(AdminAccessGuard)
@Right('billing')
@Controller('admin/billing')
export class AdminBillingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: StripeGateway,
    private readonly webhooks: StripeWebhookService,
  ) {}

  @Get('orders')
  async orders(@Query('limit') limit?: string, @Query('status') status?: string) {
    const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const rows = await this.prisma.billingOrder.findMany({
      where: status ? { status: status as never } : undefined,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        user: { select: { id: true, email: true } },
        transactions: { orderBy: { createdAt: 'desc' } },
      },
    });
    return { enabled: this.gateway.enabled, orders: rows };
  }

  @Post('orders/:id/refund')
  async refund(@Param('id') id: string, @Body() dto: RefundDto) {
    const order = await this.prisma.billingOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Billing order not found.');
    if (!order.stripePaymentIntentId) {
      throw new BadRequestException('Order has no Stripe PaymentIntent to refund.');
    }
    if (!['paid', 'partially_refunded'].includes(order.status)) {
      throw new BadRequestException(`Cannot refund an order in status "${order.status}".`);
    }
    // What went back already, as Stripe knows it: our own number follows only with its message.
    const known = await this.gateway.stripe.refunds.list({ payment_intent: order.stripePaymentIntentId, limit: 100 }).catch((err: unknown) => { throw toClientError(err, 'admin refund'); });
    // The same decision sent again, after an answer that never arrived.
    const before = known.data.find((r) => r.metadata?.attemptId === dto.attemptId);
    if (before) return { refundId: before.id, status: before.status, amount: before.amount, currency: before.currency };
    const gone = known.data.filter((r) => r.status !== 'failed' && r.status !== 'canceled').reduce((n, r) => n + r.amount, 0);
    const remaining = order.totalMinor - Math.max(order.refundedMinor, gone);
    if (remaining <= 0) throw new BadRequestException('Order is already fully refunded.');
    if (dto.amountMinor != null && dto.amountMinor > remaining) {
      throw new BadRequestException(`Refund amount exceeds remaining balance (${remaining}).`);
    }

    try {
      const refund = await this.gateway.stripe.refunds.create({
        payment_intent: order.stripePaymentIntentId,
        amount: dto.amountMinor ?? remaining,
        reason: 'requested_by_customer',
        metadata: { orderId: order.id, attemptId: dto.attemptId, ...(dto.reason ? { note: dto.reason } : {}) },
      }, { idempotencyKey: `admin-refund:${order.id}:${dto.attemptId}` });
      await billingAudit(this.prisma, 'admin.refund_initiated', order.userId, {
        orderId: order.id,
        refundId: refund.id,
        amount: refund.amount,
      });
      return { refundId: refund.id, status: refund.status, amount: refund.amount, currency: refund.currency };
    } catch (err) {
      throw toClientError(err, 'admin refund');
    }
  }

  @Get('webhooks')
  async webhooksList(@Query('limit') limit?: string, @Query('status') status?: string) {
    const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const events = await this.prisma.stripeWebhookEvent.findMany({
      where: status ? { status } : undefined,
      orderBy: { receivedAt: 'desc' },
      take,
    });
    return { events };
  }

  @NoReason()
  @Post('webhooks/:eventId/retry')
  async retryWebhook(@Param('eventId') eventId: string) {
    try {
      return await this.webhooks.retryStoredEvent(eventId);
    } catch (err) {
      throw toClientError(err, 'retry webhook event');
    }
  }
}
