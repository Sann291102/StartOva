import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberStep, takeStep } from '../charts/taraSteps';
import { getQueryClient } from '../queryClient';
import { useDisciplineStore } from './disciplineStore';
import './forgetPerson';
import { useSessionStore } from './sessionStore';
import { useWorkspaceStore } from './workspaceStore';

/** What was loaded for one person is dropped when somebody else, or nobody, is signed in. */
const person = (id: string) => ({ status: 'authenticated', offline: false, user: { id, email: `${id}@example.com` } }) as never;
const loaded = () => [getQueryClient().getQueryData(['portfolio']), useDisciplineStore.getState().saved];

describe('changing the person without loading the page afresh', () => {
  // On a server every caller gets a cache of its own; a browser has one.
  beforeAll(() => vi.stubGlobal('window', {}));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    useSessionStore.setState({ status: 'unauthenticated', user: null, offline: false });
    useSessionStore.setState(person('anna'));
    getQueryClient().setQueryData(['portfolio'], 'of anna');
    useDisciplineStore.setState({ saved: 'of anna' as never });
  });

  it('forgets for somebody else', () => {
    useSessionStore.setState(person('ben'));
    expect(loaded()).toEqual([undefined, null]);
  });

  it('forgets when the session ends', () => {
    useSessionStore.setState({ status: 'unauthenticated', user: null, offline: false });
    expect(loaded()).toEqual([undefined, null]);
  });

  it.each([['somebody else', person('ben')], ['nobody', { status: 'unauthenticated', user: null, offline: false } as never]])('what Tara drew of their trades is gone for %s, also for “undo”', (_, next) => {
    const drawing = { kind: 'dots', id: 'my-trades:0', tag: 'study', source: 'my-trades', direction: 'bullish', points: [] } as never;
    useWorkspaceStore.getState().setChartDrawings('NIFTY|15m', [drawing]);
    rememberStep({ seriesKey: 'NIFTY|15m', before: [drawing] });
    useSessionStore.setState(next);
    expect(useWorkspaceStore.getState().chartDrawings).toBeNull();
    expect(takeStep('NIFTY|15m')).toBeNull();
  });

  it('keeps everything while the server is away, or when the same person is asked for again', () => {
    useSessionStore.setState({ status: 'unauthenticated', user: null, offline: true });
    useSessionStore.setState({ status: 'loading' });
    useSessionStore.setState(person('anna'));
    expect(loaded()).toEqual(['of anna', 'of anna']);
  });
});
