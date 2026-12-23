'use client';

import { useEffect } from 'react';
import { useWorkspaceStore } from './workspaceStore';

/**
 * Global keyboard shortcut handler (Milestone 3 §7). Mounted once, high in
 * the tree (AppFrame). See lib/shortcuts.ts for the documented table shown in
 * ShortcutsHelp — keep the two in sync when adding a binding.
 *
 * `?` and `[` work without Ctrl, but never while somebody is typing.
 */
export function useKeyboardShortcuts() {
  const store = useWorkspaceStore;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === 'Escape') {
        store.getState().closeAllOverlays();
        return;
      }

      if (!mod) {
        // A plain key is a letter to whoever is typing, and a window that is open has its own keys.
        const at = e.target as HTMLElement | null;
        if (e.altKey || at?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at?.tagName ?? '') || document.querySelector('dialog[open]')) return;
        if (e.key === '?') { e.preventDefault(); store.getState().setShortcutsHelpOpen(true); }
        if (e.key === '[') store.getState().toggleSidebar();
        return;
      }

      if (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        store.setState((s) => ({ commandPaletteOpen: !s.commandPaletteOpen }));
        return;
      }

      if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        store.getState().toggleSidebar();
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        store.getState().setCommandPaletteOpen(true);
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        store.setState((s) => ({ shortcutsHelpOpen: !s.shortcutsHelpOpen }));
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [store]);
}
