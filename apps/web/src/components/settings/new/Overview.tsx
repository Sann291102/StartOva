'use client';

import { UiLink, buttonClasses } from '@startova/ui';
import { Line, SETTINGS, SettingsPage } from './parts';

/** The parts of the settings with one line each. It is linked in the rail, so it carries nothing else. */
export function SettingsOverview() {
  return (
    <SettingsPage title="Overview" lead="Your account, preferences and how StartOva behaves.">
      <div>
        {SETTINGS.slice(1).map((s) => <Line key={s.href} title={s.label} text={s.about}><UiLink href={s.href} className={buttonClasses({ variant: 'outline' })}>Open<span className="sr-only"> {s.label}</span></UiLink></Line>)}
        <Line title="Plans and billing" text="On your Profile"><UiLink href="/profile" className={buttonClasses({ variant: 'outline' })}>Open<span className="sr-only"> plans and billing</span></UiLink></Line>
      </div>
      <div className="flex flex-wrap gap-2">
        <UiLink href="/settings/privacy#export" className={buttonClasses({ variant: 'outline' })}>Export data</UiLink>
        <UiLink href="/settings/privacy#delete" className={buttonClasses({ variant: 'danger' })}>Delete account</UiLink>
      </div>
    </SettingsPage>
  );
}
