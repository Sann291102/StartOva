import { Controller, Get } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AUTONOMOUS_PAPER_PASSES,
  CURRENCY,
  DEMO_PASSES,
  GST_NOTE,
  INTELLIGENCE_PASSES,
  passPerDayInr,
  type PassTerm,
  FREE_PAPER_ORDERS_PER_DAY,
  LEARNING_MONTHLY,
  SENTINEL_TERMS,
  sentinelSaving,
} from '@startova/types';
import { StripeGateway } from '../billing/stripe.gateway';

/**
 * The product's own price list, served from one place.
 *
 * ── WHY THIS IS PUBLIC ─────────────────────────────────────────────────────
 *
 * Deliberately unauthenticated. The landing page is the primary consumer and
 * its whole job is reaching people who do not have accounts — putting prices
 * behind a login would mean a signed-out visitor could not find out what the
 * product costs, which is the opposite of the point. Nothing here is
 * user-specific: it is the same list for everyone, and it contains no
 * entitlement state. Whether a given user HAS a plan is `/entitlements/me`,
 * which is authenticated.
 *
 * ── AND WHY IT EXISTS AT ALL ───────────────────────────────────────────────
 *
 * Prices previously lived in two hardcoded frontend copies with no server
 * involvement. This is the "backend pricing configuration" that was missing:
 * one list, in `@startova/types`, served here, consumed by every surface.
 *
 * ── WHY `billingEnabled` IS ASKED, NOT ASSERTED ────────────────────────────
 *
 * It used to be the literal `false`, written when no payment provider was
 * wired. A constant cannot notice a provider being configured, so it is asked.
 * Billing is on when Stripe is configured (`StripeGateway.enabled`), the
 * same object `/payments/catalog` asks, so the two routes cannot disagree.
 */
@ApiTags('pricing')
@Controller('pricing')
export class PricingController {
  constructor(private readonly stripe: StripeGateway) {}

  @ApiResponse({
    status: 200,
    description:
      'The active price list: StartOva Intelligence and the Autonomous Paper Trading add-on as prepaid INR passes (GST extra), Learning, and the legacy Sentinel terms kept for existing subscribers (no annual term).',
  })
  @Get()
  get() {
    const billingEnabled = this.stripe.enabled;
    return {
      currency: CURRENCY,
      // Owner pricing 2026-12-22: the products on sale. Whole rupees, GST extra.
      intelligence: { currency: 'INR', gstNote: GST_NOTE, passes: INTELLIGENCE_PASSES.map(withPerDay) },
      autonomousPaper: { currency: 'INR', gstNote: GST_NOTE, requires: 'intelligence', passes: AUTONOMOUS_PAPER_PASSES.map(withPerDay) },
      // Legacy: the earlier Sentinel Pro terms, no longer sold, kept so existing subscribers' plans still read correctly.
      sentinel: SENTINEL_TERMS.map((t) => ({ ...t, saving: sentinelSaving(t) })),
      learning: { monthly: LEARNING_MONTHLY },
      demoPasses: DEMO_PASSES,
      free: { paperOrdersPerDay: FREE_PAPER_ORDERS_PER_DAY },
      // Stated in the payload rather than only in the UI: any client rendering
      // this list is obliged to say the same thing, and a client that forgets
      // cannot claim it was not told.
      billingEnabled,
      // Dropped entirely once billing is on — a `notice` that is present but
      // empty is something clients render as a blank callout, and one that
      // still reads "not enabled" would be the very lie this route exists to
      // avoid. Absent means "nothing to disclose".
      ...(billingEnabled ? {} : { notice: 'Payments are not enabled yet. No account can be charged.' }),
    };
  }
}

function withPerDay(t: PassTerm) {
  return { ...t, perDayInr: passPerDayInr(t) };
}
