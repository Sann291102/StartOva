'use client';

import { LineIcon, UiLink, buttonClasses } from '@startova/ui';
import { usePaperAutopilot } from '@/lib/intelligence/api';
import { Autopilot } from './Autopilot';

/**
 * The tabs Agents and Institutional Traders for somebody with Basic. It asks the
 * server for nothing the agents did. Whoever let the agent trade on paper while they
 * had Gold can still see that here and withdraw it.
 */
export function AgentsLocked() {
  const given = usePaperAutopilot().data?.consent.given === true;
  return (
    <div className="py-6" data-testid="intel-agents-locked">
      <h2 className="flex items-center gap-2 text-[20px] font-bold"><LineIcon name="lock" size={20} />The agents are part of Gold</h2>
      <p className="max-w-[60ch] py-3 text-[14px]">You would see how many stocks each step found, what every agent checked, and where they disagreed. The ten checks of every stock stay open to you in its record.</p>
      <UiLink href="/intelligence/plans" className={buttonClasses()}>See the plans</UiLink>
      {given && <div className="max-w-[640px] pt-8"><Autopilot /></div>}
    </div>
  );
}
