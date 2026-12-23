import type { Metadata } from 'next';
import { PageHeader } from '@startova/ui';
import { PriceCases } from '@/components/shell/PriceCases';

export const metadata: Metadata = { title: 'Where prices come from — StartOva' };

/** Board "Price-Source": what the price line says, and what it means. */
export default function PricesPage() {
  return (
    <div className="px-5 pb-10 max-[760px]:px-4">
      <PageHeader title="Where prices come from" context="The line at the top of every page says the source, and says when prices are late." />
      <PriceCases />
      <section className="flex flex-col gap-2.5 border-t border-border pt-4 text-[13px]">
        <h2 className="text-[14px] font-semibold text-text">Who decides</h2>
        <p className="max-w-[520px] text-text">An operator sets it for everyone, on the server. The page never decides by itself, and a customer cannot switch the delay off.</p>
      </section>
    </div>
  );
}
