import { forgetRecords } from '../charts/recordStore';
import { forgetSteps } from '../charts/taraSteps';
import { getQueryClient } from '../queryClient';
import { useDisciplineStore } from './disciplineStore';
import { useSessionStore } from './sessionStore';
import { useStrategyBasket } from './strategyBasketStore';
import { useWorkspaceStore } from './workspaceStore';

/**
 * Nothing of one person stays in the page for the next. Signing out and in again
 * need not reload the page, so what was loaded for a person is dropped the moment
 * nobody, or somebody else, is signed in. A server that is away changes nothing.
 *
 * Imported once, by the frame.
 */
let person: string | null = null;

function look({ user, status, offline }: Pick<ReturnType<typeof useSessionStore.getState>, 'user' | 'status' | 'offline'>) {
  const now = user?.id ?? (status === 'unauthenticated' && !offline ? null : person);
  if (now === person) return;
  const before = person;
  person = now;
  if (!before) return;
  getQueryClient().clear();
  useDisciplineStore.getState().reset();
  // What Tara drew can show their own paper trades, and so can what "undo" would bring back.
  forgetSteps();
  forgetRecords();
  useWorkspaceStore.setState({ notifications: [], chartDrawings: null });
}

const LAST = 'startova:last-person';
/**
 * What this browser keeps between visits, the layout of Trade and the strategy
 * basket, belongs to the person who made it. It is dropped when somebody else
 * signs in, also days later, and stays when the same person comes back.
 */
function keep(id: string | undefined) {
  if (!id || typeof window === 'undefined') return;
  try {
    const last = window.localStorage.getItem(LAST);
    if (last === id) return;
    window.localStorage.setItem(LAST, id);
    if (last === null) return;
    useWorkspaceStore.getState().freshWorkspace();
    useStrategyBasket.getState().empty();
  } catch {
    // Without storage nothing was kept.
  }
}

look(useSessionStore.getState());
useSessionStore.subscribe((s) => {
  look(s);
  keep(s.user?.id);
});
