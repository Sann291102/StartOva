'use client';

import { Button } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';

/** Opens Tara beside the page. */
export function AskTara() {
  const open = useWorkspaceStore((s) => s.setAiDockOpen);
  return <Button variant="outline" onClick={() => open(true)}>Ask</Button>;
}
