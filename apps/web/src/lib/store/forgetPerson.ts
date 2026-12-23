import { getQueryClient } from '../queryClient';
import { useDisciplineStore } from './disciplineStore';
import { useSessionStore } from './sessionStore';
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
  useWorkspaceStore.setState({ notifications: [] });
}

look(useSessionStore.getState());
useSessionStore.subscribe(look);
