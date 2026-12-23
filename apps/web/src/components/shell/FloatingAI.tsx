'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { cn, TaraStar } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { ASSISTANT_TRIGGER_LABEL } from '@/lib/assistant/identity';

const TaraPanel = dynamic(() => import('./TaraPanel'), { ssr: false });

/**
 * Tara's round button, on every page inside the app. Her panel, with everything
 * that understands and carries out a question, is fetched when she is first
 * opened and then stays mounted, so closing her does not lose the conversation.
 *
 * z-[120] puts both above the limits window (z-[110]): see TaraPanel.
 */
export function FloatingAI() {
  const open = useWorkspaceStore((s) => s.aiDockOpen);
  const setOpen = useWorkspaceStore((s) => s.setAiDockOpen);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (open) setWanted(true);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={ASSISTANT_TRIGGER_LABEL}
        aria-expanded={open}
        className={cn(
          // On a phone she stands in the head of the page: a round button would lie over the buttons at the bottom.
          'tara-round fixed bottom-5 right-5 z-[120] grid max-[760px]:hidden h-[52px] w-[52px] place-items-center rounded-full transition-transform duration-micro',
          'hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-text',
          open && 'pointer-events-none opacity-0',
        )}
      >
        <TaraStar size={42} />
      </button>
      {wanted && <TaraPanel />}
    </>
  );
}
