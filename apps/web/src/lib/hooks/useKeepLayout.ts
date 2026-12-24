'use client';

import { useEffect, useRef } from 'react';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { openTime, useWorkspaceStore } from '@/lib/store/workspaceStore';

const SAVE_AFTER_MS = 900;
/**
 * The layout of Trade comes from the account when the person arrives and goes back
 * to it after a change. Without an account it stays in this browser. The frame
 * holds this, because the search and Tara change the layout from other pages too.
 */
export function useKeepLayout() {
  const loaded = useSettingsStore((s) => s.loaded);
  const layout = useWorkspaceStore((s) => s.tradeLayout);
  const time = useWorkspaceStore(openTime);
  const known = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded) { known.current = null; return; }
    const saved = useSettingsStore.getState().prefs.layout.trade;
    const now = { ...layout, time };
    if (known.current === null) {
      known.current = JSON.stringify(saved ?? now);
      if (saved && JSON.stringify(now) !== known.current) {
        const { time: at, ...rest } = saved;
        const s = useWorkspaceStore.getState();
        s.setTradeLayout(rest);
        s.setChartTimeframe(at as typeof time);
      }
      return;
    }
    const text = JSON.stringify(now);
    if (text === known.current) return;
    const t = setTimeout(() => {
      known.current = text;
      void useSettingsStore.getState().replace('layout', { trade: now });
    }, SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [loaded, layout, time]);
}
