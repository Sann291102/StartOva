'use client';

import { DidNotLoad } from '@/components/public/DidNotLoad';

/**
 * Inside the app group on purpose: menu, top bar and ticker stay, and only the
 * page area says that it failed. `reset` draws the page again without a reload.
 */
export default function WorkspaceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <DidNotLoad error={error} reset={reset} home="/dashboard" help="/settings/help" />;
}
