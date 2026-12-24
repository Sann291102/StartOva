import type { ReactNode } from 'react';
import { PageHeader } from '@startova/ui';
import { SettingsMenu } from '@/components/settings/new/parts';

export const metadata = { title: 'Settings — StartOva' };

/** The list of parts beside the open one. The page's only main heading is "Settings". */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Settings" className="!pb-2" />
      <div className="flex gap-x-8 gap-y-4 max-[1000px]:flex-col">
        <SettingsMenu />
        <div className="min-w-0 flex-1 pt-1.5">{children}</div>
      </div>
    </div>
  );
}
