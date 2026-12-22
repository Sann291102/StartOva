import { redirect } from 'next/navigation';

/**
 * Plans and entitlements moved to Profile (Task 2, 2026-12-22). This route
 * stays so old links, bookmarks and notifications still land somewhere real.
 */
export default function SubscriptionSettingsPage() {
  redirect('/profile#subscriptions');
}
