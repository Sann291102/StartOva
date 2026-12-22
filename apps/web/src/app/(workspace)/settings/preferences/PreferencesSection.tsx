'use client';

import { useEffect, useRef, useState } from 'react';
import { Card, buttonClasses, cn } from '@startova/ui';
import { api } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { LANDING_ROUTES } from '@/lib/settings/preferences';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { SaveStatus, Select, SettingRow, SignInRequired, Toggle } from '@/components/settings/controls';

/**
 * Settings → Preferences.
 *
 * Everything on this page persists to the `general` preference document on the
 * account. Where a preference has a reader, the comment on the field in
 * `lib/settings/preferences.ts` names it.
 *
 * Language and currency are shown as unavailable rather than offered. StartOva
 * ships no translations — there is no i18n framework, no message catalogue and
 * no locale routing — and every figure in the product is rupee-denominated all
 * the way down to the OMS, which stores integer quantities against INR prices.
 * A language picker with one language, or a currency picker that changed a
 * symbol without converting a number, would both be worse than the honest
 * absence.
 *
 * The learning level (experience and options familiarity) moved here from the
 * old Account page (Task 2, 2026-12-22). It is stored on the account itself
 * (`PATCH /auth/me`), not in the preference document.
 */
function LearningLevelCard() {
  const user = useSessionStore((s) => s.user);
  const [experienceLevel, setExperienceLevel] = useState('beginner');
  const [optionsFamiliarity, setOptionsFamiliarity] = useState('new');
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Seeded once from the account; a later session refresh never overwrites a
  // choice the customer has made but not saved yet.
  const seeded = useRef(false);
  useEffect(() => {
    if (!user || seeded.current) return;
    seeded.current = true;
    setExperienceLevel(user.experienceLevel || 'beginner');
    setOptionsFamiliarity(user.optionsFamiliarity || 'new');
  }, [user]);

  async function save() {
    setSaving(true);
    setState(null);
    try {
      await api('/auth/me', { method: 'PATCH', body: JSON.stringify({ experienceLevel, optionsFamiliarity }) });
      // Put the server's copy of the account in the shared session so every
      // surface sees the new level. Not init(): that passes through 'loading'
      // and would unmount this card mid-save.
      useSessionStore.setState({ user: await api('/auth/me') });
      setState({ ok: true, text: 'Saved to your account.' });
    } catch (err) {
      setState({ ok: false, text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Learning level">
      <SettingRow
        label="Experience level"
        htmlFor="experience-level"
        hint="Used to pitch explanations and learning material at the right level."
        control={
          <Select
            id="experience-level"
            label="Experience level"
            value={experienceLevel}
            onChange={setExperienceLevel}
            options={[
              { value: 'beginner', label: 'Beginner' },
              { value: 'intermediate', label: 'Intermediate' },
              { value: 'advanced', label: 'Advanced' },
            ]}
          />
        }
      />
      <SettingRow
        label="Options familiarity"
        htmlFor="options-familiarity"
        hint="How much the option-chain and contract surfaces explain as they go."
        control={
          <Select
            id="options-familiarity"
            label="Options familiarity"
            value={optionsFamiliarity}
            onChange={setOptionsFamiliarity}
            options={[
              { value: 'new', label: 'New to options' },
              { value: 'basic', label: 'Basic concepts' },
              { value: 'active', label: 'Actively practising' },
            ]}
          />
        }
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" disabled={saving} onClick={() => void save()} className={buttonClasses({ variant: 'primary', size: 'sm' })}>
          {saving ? 'Saving…' : 'Save learning level'}
        </button>
        {state && <span className={cn('text-[11px] font-semibold', state.ok ? 'text-up' : 'text-down')}>{state.text}</span>}
      </div>
    </Card>
  );
}

export function PreferencesSection() {
  const signedIn = useSessionStore((s) => s.status === 'authenticated');
  const prefs = useSettingsStore((s) => s.prefs.general);
  const update = useSettingsStore((s) => s.update);
  const saving = useSettingsStore((s) => s.saveState.general === 'saving');

  if (!signedIn) {
    return (
      <SettingsSection title="Preferences" description="How StartOva behaves and what it opens on.">
        <SignInRequired what="set your preferences" />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title="Preferences" description="How StartOva behaves and what it opens on.">
      <Card title="Application" actions={<SaveStatus section="general" />}>
        <SettingRow
          label="Landing page"
          htmlFor="landing-route"
          hint="Where you arrive after signing in."
          control={
            <Select
              id="landing-route"
              label="Landing page"
              disabled={saving}
              value={prefs.landingRoute}
              options={LANDING_ROUTES.map((r) => ({ value: r.value, label: r.label }))}
              onChange={(landingRoute) => void update('general', { landingRoute })}
            />
          }
        />
        <SettingRow
          label="Number format"
          htmlFor="number-format"
          hint="Indian grouping writes 12,34,567; international writes 1,234,567. Applies to figures rendered through the shared formatter."
          control={
            <Select
              id="number-format"
              label="Number format"
              disabled={saving}
              value={prefs.numberFormat}
              options={[
                { value: 'en-IN', label: 'Indian (12,34,567)' },
                { value: 'en-US', label: 'International (1,234,567)' },
              ]}
              onChange={(numberFormat) => void update('general', { numberFormat })}
            />
          }
        />
        <SettingRow
          label="Date format"
          htmlFor="date-format"
          hint="Used where StartOva renders a date through the preference-aware formatter."
          control={
            <Select
              id="date-format"
              label="Date format"
              disabled={saving}
              value={prefs.dateFormat}
              options={[
                { value: 'dd-mm-yyyy', label: '31-12-2026' },
                { value: 'yyyy-mm-dd', label: '2026-12-31' },
                { value: 'mm-dd-yyyy', label: '12-31-2026' },
              ]}
              onChange={(dateFormat) => void update('general', { dateFormat })}
            />
          }
        />
        <SettingRow
          label="Compact layout"
          htmlFor="density"
          hint="Tightens row height and padding on dense tables. Applied as a data attribute on the document, so it affects the whole app rather than one page."
          control={
            <Toggle
              id="density"
              label="Compact layout"
              disabled={saving}
              checked={prefs.density === 'compact'}
              onChange={(compact) => void update('general', { density: compact ? 'compact' : 'comfortable' })}
            />
          }
        />
      </Card>

      <LearningLevelCard />

      <Card title="Not available">
        <SettingRow
          label="Language"
          hint="StartOva is English-only."
          unavailable="No translations exist — there is no i18n framework or message catalogue in the app, so there is nothing to switch between."
          control={<span className="text-sm text-muted">English</span>}
        />
        <SettingRow
          label="Currency"
          hint="Every price, charge and P&L figure in StartOva is in Indian rupees."
          unavailable="The order engine is rupee-denominated end to end. A currency selector would change a symbol without converting a number, which would misstate your account."
          control={<span className="text-sm text-muted">INR (₹)</span>}
        />
        <SettingRow
          label="Timezone"
          hint="Market times are shown in IST, which is the exchange's timezone."
          unavailable="Chart axes, session boundaries and the market calendar are all IST-relative by construction; rendering them in another zone would move the trading day."
          control={<span className="text-sm text-muted">Asia/Kolkata (IST)</span>}
        />
        <SettingRow
          label="Default market and instrument"
          hint="Which instrument the Trade workspace opens on."
          unavailable="The workspace already remembers the last instrument you selected, per device. A second, server-side default would fight with it."
          control={<span className="text-sm text-muted">Last used</span>}
        />
      </Card>
    </SettingsSection>
  );
}
