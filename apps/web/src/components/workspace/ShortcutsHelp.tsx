'use client';

import { Button, Dialog } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { SHORTCUTS } from '@/lib/shortcuts';

/** The keys that work (board "Shortcuts"). Only keys that do something are listed. */
export function ShortcutsHelp() {
  const open = useWorkspaceStore((s) => s.shortcutsHelpOpen);
  const setOpen = useWorkspaceStore((s) => s.setShortcutsHelpOpen);
  return (
    <Dialog open={open} title="Keyboard shortcuts" onClose={() => setOpen(false)} className="w-[min(calc(100vw-24px),720px)]" actions={<Button variant="outline" onClick={() => setOpen(false)}>Close</Button>}>
      <p className="text-[13px] text-muted">Press ? on any page.</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-x-8 gap-y-4">
        {SHORTCUTS.map(({ group, keys }) => (
          <section key={group} className="border-t border-border pt-3">
            <h3 className="pb-1.5 text-[14px] font-semibold">{group}</h3>
            <dl>
              {keys.map(({ combo, description }) => (
                <div key={combo} className="flex min-h-[32px] items-center justify-between gap-3 border-b border-border text-[13px]">
                  <dt className="text-muted">{description}</dt>
                  <dd className="shrink-0 font-semibold">{combo}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
