import { describe, expect, it } from 'vitest';
import { mayCreateDemoAccount } from './demo-account';

/** The demo account's password is in a public repository. It may exist on a developer's machine and nowhere else. */
describe('mayCreateDemoAccount', () => {
  const local = 'postgresql://u:p@localhost:5433/startova';

  it('allows a database on this machine', () => {
    expect(mayCreateDemoAccount({ DATABASE_URL: local })).toBe(true);
    expect(mayCreateDemoAccount({ DATABASE_URL: 'postgresql://u:p@127.0.0.1:5435/x' })).toBe(true);
  });

  it('refuses any other database, and production everywhere', () => {
    expect(mayCreateDemoAccount({ DATABASE_URL: 'postgresql://u:p@db.example.com/startova' })).toBe(false);
    expect(mayCreateDemoAccount({ DATABASE_URL: 'postgresql://u:p@postgres:5432/startova' })).toBe(false);
    expect(mayCreateDemoAccount({ DATABASE_URL: local, NODE_ENV: 'production' })).toBe(false);
  });

  it('refuses when it cannot tell', () => {
    expect(mayCreateDemoAccount({})).toBe(false);
    expect(mayCreateDemoAccount({ DATABASE_URL: 'not a url' })).toBe(false);
  });
});
