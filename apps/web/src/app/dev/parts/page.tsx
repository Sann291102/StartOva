import { notFound } from 'next/navigation';
import { PartsBench } from './PartsBench';

/**
 * The shared parts, laid out like the boards "States" and "Dialogs", so that
 * `tests/visual/compare-boards.mjs` can lay a picture of one over the other.
 * All names and prices are samples of the design. Never reachable in production.
 */
export default async function PartsPage({ searchParams }: { searchParams: Promise<{ board?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  return <PartsBench board={(await searchParams).board === 'Dialogs' ? 'Dialogs' : 'States'} />;
}
