'use client';

import { buttonClasses, cn } from '@startova/ui';
import { useWorkspaceStore, type ThemeName } from '@/lib/store/workspaceStore';
import { Popover } from '../workspace/Popover';
import { SunIcon, MoonIcon, ContrastIcon, CheckIcon, DeviceIcon, ThemeIcon } from './icons';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';

const THEMES: Array<{ id: ThemeName; label: string; icon: typeof SunIcon }> = [
  { id: 'dark', label: 'Dark', icon: MoonIcon },
  { id: 'light', label: 'Light', icon: SunIcon },
  // Added with the Settings -> Appearance screen. Resolved to dark or light
  // against prefers-color-scheme before it is painted; see resolveTheme().
  { id: 'system', label: 'System', icon: DeviceIcon },
  { id: 'high-contrast', label: 'High Contrast', icon: ContrastIcon },
];

/** ThemeMenu — Theme Engine switcher (Milestone 3 §9): dark/light/high-contrast, token-driven. */
export function ThemeMenu() {
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const updatePrefs = useSettingsStore((s) => s.update);
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0];

  return (
    <Popover
      align="right"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-label="Change theme"
          aria-expanded={open}
          aria-haspopup="menu"
          title={`Theme: ${current.label}`}
          className={buttonClasses({ variant: 'outline', className: '!px-2.5' })}
        >
          <ThemeIcon className="h-4 w-4" />
        </button>
      )}
    >
      {(close) => (
        <div role="menu" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="menuitemradio"
              aria-checked={t.id === theme}
              onClick={() => {
                setTheme(t.id);
                // Persist to the account as well, so the choice follows the
                // user to their other devices rather than living only in this
                // browser's localStorage. Fire-and-forget: the local switch has
                // already happened and must not wait on, or be undone by, a
                // network call. Signed-out visitors keep the local-only
                // behaviour this menu has always had.
                if (signedIn) void updatePrefs('appearance', { theme: t.id });
                close();
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-[13px]',
                'transition-colors duration-micro hover:bg-hover',
                t.id === theme ? 'text-accent' : 'text-text',
              )}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
              {t.id === theme && <CheckIcon className="ml-auto h-3.5 w-3.5" />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
