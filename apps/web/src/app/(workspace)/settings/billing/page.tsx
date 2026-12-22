import { redirect } from 'next/navigation';

/**
 * Billing moved to Profile (Task 2, 2026-12-22). This route stays because
 * emails already sent, bookmarks and the card-setup return link point here.
 * Only the one query value the billing details read (`card=added`) is passed on.
 */
export default async function BillingSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  redirect(sp.card === 'added' ? '/profile?card=added#billing' : '/profile#billing');
}
