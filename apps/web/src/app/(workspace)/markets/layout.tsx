import type { ReactNode } from 'react';
import { MarketsHead } from '@/components/markets/MarketsHead';

export default function MarketsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 pb-10 max-[760px]:px-4">
      <MarketsHead />
      {children}
    </div>
  );
}
