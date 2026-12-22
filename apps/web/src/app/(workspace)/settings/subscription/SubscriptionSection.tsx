'use client';

import Link from 'next/link';
import { Badge, Card, buttonClasses, cn } from '@startova/ui';
import { GST_NOTE, INTELLIGENCE_PASSES, inr, passDuration } from '@startova/types';
import { useSessionStore } from '@/lib/store/sessionStore';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { SignInRequired } from '@/components/settings/controls';

/**
 * Settings → Subscription.
 *
 * This is the old `/settings` page's real content, moved rather than rewritten:
 * the entitlement state from `GET /entitlements/me` and the Intelligence pass
 * list from `@startova/types` (one source, also served by `GET /pricing`).
 *
 * The access-code box was removed on 2026-12-22 with the public setup codes it
 * pre-filled (audit P0-2). Promotional codes return through a proper promotion
 * system; until then no code can be redeemed, so no box is offered.
 *
 * ── WHAT IS DELIBERATELY NOT CLAIMED ───────────────────────────────────────
 *
 * `GET /entitlements/me` returns a flat capability list. It does not say which
 * term an account is on, when it renews, or what it cost — no endpoint does.
 * So this page shows entitlements truthfully as "active / not active" and says
 * that renewal and billing history are not exposed, rather than inventing a
 * renewal date. Checkout itself lives at `/checkout`, which is where the real
 * payment flow is; there is no second payment path here.
 */
/** Capabilities the app actually gates on, with what each unlocks. */
const CAPABILITY_LABELS: Record<string, string> = {
  sentinel: 'StartOva Intelligence — live market-structure research with its evidence, and the Learning Hub',
  paper_autopilot: 'Autonomous Paper Trading add-on — agent paper trades in your paper account, paper only',
  ai_research: 'AI-assisted research in the Research workspace',
  ai_assistant: 'Daily AI questions to Tara and the AI research tools',
  ai_tokens: 'Daily AI token allowance for those questions',
};

export function SubscriptionSection() {
  const status = useSessionStore((s) => s.status);
  const capabilities = useSessionStore((s) => s.capabilities);
  const hasSentinel = useSessionStore((s) => s.hasCapability('sentinel'));
  if (status !== 'authenticated') {
    return (
      <SettingsSection title="Subscription" description="Your plan and what it entitles you to.">
        <SignInRequired what="see your plan and entitlements" />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title="Subscription" description="Your plan and what it entitles you to.">
      <Card title="Current access">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-text">
            {hasSentinel ? 'StartOva Intelligence is active on your account' : 'Free — paper trading and market data'}
          </span>
          <Badge tone={hasSentinel ? 'positive' : 'neutral'} className="px-1.5 py-0 text-[9px]">
            {hasSentinel ? 'ACTIVE' : 'FREE'}
          </Badge>
        </div>

        <div className="mt-3">
          <div className="text-[11px] font-bold uppercase tracking-wide text-faint">Entitlements</div>
          {capabilities.length === 0 ? (
            <p className="mt-1 text-xs text-muted">
              No premium capabilities on this account. Everything outside StartOva Intelligence — markets,
              portfolio, paper trading, orders, positions, learning, research, news — is included.
            </p>
          ) : (
            <ul className="mt-1 space-y-1">
              {capabilities.map((c) => (
                <li key={c} className="flex items-start gap-2 text-xs text-muted">
                  <span aria-hidden="true" className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-up" />
                  <span>
                    <span className="font-mono font-semibold text-text">{c}</span>
                    {CAPABILITY_LABELS[c] ? ` — ${CAPABILITY_LABELS[c]}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="mt-3 max-w-prose text-[11px] leading-relaxed text-faint">
          Entitlements are decided server-side on every request. What you see here is what the API
          says your account holds — the interface cannot grant itself a capability, and a premium
          surface stays gated even if this page were wrong.
        </p>
      </Card>

      {hasSentinel ? (
        <Card className="border-up bg-up-bg">
          <p className="text-sm text-text">
            Your plan unlocks StartOva Intelligence. Another pass adds its days after the one running.
          </p>
          <Link href="/intelligence" className={cn('mt-3 inline-flex', buttonClasses({ variant: 'primary', size: 'sm' }))}>
            Open Intelligence →
          </Link>
        </Card>
      ) : (
        <Card title="StartOva Intelligence" subtitle="· premium research">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {INTELLIGENCE_PASSES.map((p) => (
              <div key={p.id} className="flex flex-col rounded-card border border-border bg-card p-4">
                <div className="text-sm font-semibold text-text">{p.term}</div>
                <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-text">
                  {inr(p.priceInr)}
                  <span className="text-xs font-normal text-faint"> + GST</span>
                </div>
                <div className="text-[11px] text-faint">{passDuration(p)}</div>
              </div>
            ))}
          </div>
          <Link href="/intelligence/plans" className={cn('mt-3 inline-flex', buttonClasses({ variant: 'primary', size: 'sm' }))}>
            See plans →
          </Link>
          <p className="mt-2 text-[11px] text-faint">
            Prepaid passes in rupees; {GST_NOTE.charAt(0).toLowerCase() + GST_NOTE.slice(1)} StartOva Intelligence explains
            market structure; it is never investment advice. Checkout is the only payment path in the app.
          </p>
        </Card>
      )}

      <Card title="Not available here">
        <ul className="space-y-1.5 text-xs text-muted">
          <li>
            <span className="font-semibold text-text">Renewal date and billing history.</span> The
            entitlements API returns a capability list only; no route exposes the term you are on,
            when it renews, or past invoices.
          </li>
          <li>
            <span className="font-semibold text-text">Cancel or downgrade in-app.</span> There is no
            self-service cancellation route. Contact support from{' '}
            <Link href="/settings/help" className="text-accent hover:underline">
              Help &amp; Support
            </Link>
            .
          </li>
          <li>
            <span className="font-semibold text-text">Saved payment methods.</span> StartOva does not
            store cards; checkout is handled by the payment provider.
          </li>
          <li>
            <span className="font-semibold text-text">Usage limits.</span> Quota counters exist
            server-side for some capabilities but are not exposed to account holders by any route.
          </li>
        </ul>
      </Card>
    </SettingsSection>
  );
}
