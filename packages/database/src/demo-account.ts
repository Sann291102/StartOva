const THIS_MACHINE = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * May the seed create the demo account?
 *
 * Its password stands in a public repository and it holds a paid plan, so it may
 * exist only in a database on the developer's own machine. The seed itself also
 * writes the plan rows every deployment needs, which is why this asks about the
 * database rather than trusting that nobody seeds a server.
 */
export function mayCreateDemoAccount(env: { DATABASE_URL?: string; NODE_ENV?: string }): boolean {
  if (env.NODE_ENV === 'production') return false;
  try {
    return THIS_MACHINE.has(new URL(env.DATABASE_URL ?? '').hostname);
  } catch {
    return false;
  }
}
