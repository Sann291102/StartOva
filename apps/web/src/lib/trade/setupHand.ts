import type { SetupView } from './setup';

/**
 * What the open Trade page can say about an agent's trade on its chart, for Tara. The page
 * holds the trade and does the drawing; she asks for it by saying "draw", and names no price.
 */
export type SetupHand =
  | { state: 'ready'; setup: SetupView; draw: () => void }
  | { state: 'loading' }
  /** No agent holds, or held, what is on this chart. */
  | { state: 'no_trade' }
  | { state: 'failed' }
  /** The server knows the trade and has no setup for it. Its own words say why. */
  | { state: 'none'; text: string };

let hand: SetupHand | null = null;
export const offerSetup = (next: SetupHand | null): void => { hand = next; };
/** Null when no Trade page is open. */
export const openSetup = (): SetupHand | null => hand;
