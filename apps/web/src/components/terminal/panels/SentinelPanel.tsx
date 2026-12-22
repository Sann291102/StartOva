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
 * answer 410 now). A customer without the plan sees the way to the plans,
 * because the same `sentinel` capability unlocks Intelligence. The coupon box
 * and the printed setup code were removed on 2026-12-22 (audit P0-2).
 */
export function SentinelPanel({ className, actions, collapsed }: DockPanelContentProps) {
  const [mounted, setMounted] = useState(false);
  const hasSentinel = useSessionStore((s) => s.hasCapability('sentinel'));

  useEffect(() => {
    setMounted(true);
  }, []);

  const isEntitled = mounted && hasSentinel;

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
            StartOva Intelligence: market structure, the agents&apos; reading and your pinned symbols, in one screen.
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
            <Link href="/intelligence/plans" className={buttonClasses({ variant: 'primary', size: 'sm' })}>
              See StartOva Intelligence plans
            </Link>
          </div>

          <p className="text-[10px] text-faint">Observation only — never investment advice.</p>
        </div>
      )}
    </Panel>
  );
}
