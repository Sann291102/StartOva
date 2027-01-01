'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchAccountOverview, type AccountSubscription } from '@/lib/account';
import { useSessionStore } from '@/lib/store/sessionStore';
import { qk } from './keys';

export interface PlanLine {
  text: string;
  href: string;
}

const NONE: PlanLine = { text: 'See plans', href: '/intelligence/plans' };

/** "Intelligence, 21 days left". What a person holds and how long is left are the server's figures. */
export function planLine(current: ReadonlyArray<Pick<AccountSubscription, 'plan' | 'isAddOn' | 'state' | 'renewal' | 'remainingSeconds' | 'waitsUntil'>> | undefined): PlanLine {
  // Days that wait behind a higher plan are not the ones running now.
  const held = current?.find((s) => !s.isAddOn && !s.waitsUntil && (s.state === 'active' || s.state === 'grace'));
  if (!held) return NONE;
  // "StartOva Intelligence — 30-day pass" is "Intelligence" here; the profile has the full name.
  const name = held.plan.replace(/^StartOva\s+/, '').split(/\s+[—–(-]/)[0]!.trim();
  const href = '/profile';
  if (held.remainingSeconds == null || held.renewal === 'auto') return { text: name, href };
  const days = Math.floor(held.remainingSeconds / 86_400);
  return { text: `${name}, ${days < 1 ? 'last day' : days === 1 ? '1 day left' : `${days} days left`}`, href };
}

export function usePlanLine(): PlanLine {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const { data } = useQuery({ queryKey: qk.accountOverview(), queryFn: fetchAccountOverview, enabled: signedIn, staleTime: 5 * 60_000, retry: false });
  // Nothing is claimed before the server answered.
  return data ? planLine(data.current) : { text: '', href: '/profile' };
}
