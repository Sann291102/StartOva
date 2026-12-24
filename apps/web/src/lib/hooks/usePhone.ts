import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 760px)';
const subscribe = (changed: () => void) => {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener('change', changed);
  return () => mq.removeEventListener('change', changed);
};

/** For a phone that shows something else, not only something narrower. False on the server. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
