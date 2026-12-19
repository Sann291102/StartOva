import { describe, expect, it } from 'vitest';
import { STORAGE_KEY_MOVES, STORAGE_MIGRATION_SCRIPT } from './storage-migration';

function fakeStorage(init: Record<string, string>) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

function run(local: ReturnType<typeof fakeStorage>, session: ReturnType<typeof fakeStorage>) {
  // The script is plain ES5 that reads `window.localStorage` / `window.sessionStorage`.
  new Function('window', STORAGE_MIGRATION_SCRIPT)({ localStorage: local, sessionStorage: session });
}

describe('storage-key migration script', () => {
  it('moves every old key to its new name and deletes the old one', () => {
    const [oldToken, newToken] = STORAGE_KEY_MOVES[0];
    const [oldLayout, newLayout] = STORAGE_KEY_MOVES[3];
    const local = fakeStorage({ [oldToken]: 'jwt-1', [oldLayout]: '{"state":{"theme":"light"}}', unrelated: 'x' });
    const session = fakeStorage({ [oldToken]: 'jwt-tab' });
    run(local, session);
    expect(local.dump()).toEqual({ [newToken]: 'jwt-1', [newLayout]: '{"state":{"theme":"light"}}', unrelated: 'x' });
    expect(session.dump()).toEqual({ [newToken]: 'jwt-tab' });
  });

  it('never overwrites a value already stored under the new name', () => {
    const [oldToken, newToken] = STORAGE_KEY_MOVES[0];
    const local = fakeStorage({ [oldToken]: 'stale', [newToken]: 'current' });
    run(local, fakeStorage({}));
    expect(local.dump()).toEqual({ [newToken]: 'current' });
  });

  it('survives storage that throws on access', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(() => new Function('window', STORAGE_MIGRATION_SCRIPT)({ localStorage: throwing, sessionStorage: throwing })).not.toThrow();
  });

  it('only renames to StartOva keys', () => {
    for (const [, next] of STORAGE_KEY_MOVES) expect(next.startsWith('startova')).toBe(true);
  });
});
