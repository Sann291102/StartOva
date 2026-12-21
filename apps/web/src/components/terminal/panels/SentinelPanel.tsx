'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Panel, Badge, buttonClasses } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { IntelligenceIcon } from '../../shell/icons';
import type { DockPanelContentProps } from './types';

/** The observation-only guardrail, shown to a customer without the plan (never a buy/sell instruction). */
const OBSERVATION_ONLY = 'StartOva Intelligence shows how the market is structured and why — never a buy/sell instruction.';

/**
 * The `sentinel` slot in the trade workspace. The panel kind keeps its name so
 * saved layouts still load.
 *
 * PR D (owner decision 2026-12-21): the customer AI Sentinel workspace is
 * retired and its market reading lives in StartOva Intelligence, so a customer
 * with the plan gets a way there and nothing here calls a Sentinel route (they
 * answer 410 now). A customer without the plan still sees the plan and coupon
 * path, because the same `sentinel` capability unlocks Intelligence.
 */
export function SentinelPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const [mounted, setMounted] = useState(false);
  const hasSentinel = useSessionStore((s) => s.hasCapability('sentinel'));
  const redeemCoupon = useSessionStore((s) => s.redeemCoupon);
  const [couponCode, setCouponCode] = useState('HashtagStartOvaSetup100');
  const [couponMsg, setCouponMsg] = useState<{ success?: boolean; text: string } | null>(null);
  const [redeeming, setRedeeming] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isEntitled = mounted && hasSentinel;


  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (redeeming) return;
    setRedeeming(true);
    setCouponMsg(null);
    try {
      const res = await redeemCoupon(couponCode);
      setCouponMsg({ success: res.success, text: res.message });
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <Panel
      className={className}
      collapsed={collapsed}
      title={
        <span className="flex items-center gap-1.5 normal-case">
          <IntelligenceIcon className="h-4 w-4 text-accent" />
          Intelligence
        </span>
      }
      actions={
        <>
          {isEntitled ? (
            <Badge tone="positive" className="px-1.5 py-0 text-[9px]">ACTIVE PRO</Badge>
          ) : (
            <Badge tone="warning" className="px-1.5 py-0 text-[9px]">PRO</Badge>
          )}
          {actions}
        </>
      }
    >
      {isEntitled ? (
        <div className="flex flex-col items-center gap-3 p-4 text-center" data-testid="trade-intelligence-panel">
          <p className="text-xs text-muted">
            AI Sentinel has moved into StartOva Intelligence: market structure, the agents&apos; reading and your pinned symbols, in one screen.
          </p>
          <Link href="/intelligence" className={buttonClasses({ variant: 'primary', size: 'sm' })}>
            Open Intelligence
          </Link>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 p-4 text-center">
          <p className="text-xs text-muted">
            {OBSERVATION_ONLY} Unlock it to see the live reading.
          </p>

          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/checkout?item=sentinel_1m" className={buttonClasses({ variant: 'primary', size: 'sm' })}>
              Upgrade to Sentinel Pro
            </Link>
            <Link href="/sentinel" className={buttonClasses({ variant: 'outline', size: 'sm' })}>
              See plans
            </Link>
          </div>

          <form onSubmit={handleApplyCoupon} className="w-full space-y-2 max-w-xs mt-1">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value)}
                placeholder="Enter coupon code"
                className="w-full rounded-lg border border-border2 bg-bg px-2.5 py-1.5 text-xs text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus font-mono"
              />
              <button
                type="submit"
                disabled={redeeming}
                className={buttonClasses({ variant: 'primary', size: 'sm' })}
              >
                {redeeming ? 'Redeeming…' : 'Redeem'}
              </button>
            </div>
            {couponMsg && (
              <p className={`text-[11px] font-medium ${couponMsg.success ? 'text-up' : 'text-down'}`}>
                {couponMsg.text}
              </p>
            )}
          </form>

          <p className="text-[10px] bg-hover px-2 py-1 rounded text-faint border border-border">
            Use code <span className="font-mono text-accent font-semibold">HashtagStartOvaSetup100</span> for 1 Month 100% Free PRO
          </p>

          <p className="text-[10px] text-faint">Observation only — never investment advice.</p>
        </div>
      )}
    </Panel>
  );
}
