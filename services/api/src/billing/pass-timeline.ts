/**
 * The order in which paid Intelligence days run.
 *
 * The highest plan runs first and a lower one waits behind it, so moving up
 * starts at once and no paid day is lost (owner, 2027-01-01). Within one level
 * passes run in the order they end, as they always did. Each row's `expiresAt`
 * is the end of its own days on that one line. A waiting lower pass is live
 * meanwhile, which changes nothing: the higher plan opens all it does.
 *
 * Pure: fulfilment reads the passes and writes the answer.
 */
export const PASS_LEVEL: Readonly<Record<string, number>> = {
  intelligence_basic: 1,
  // The one pass sold before the three plans opened the agents too.
  intelligence: 2,
  intelligence_gold: 2,
  intelligence_premium: 3,
};

export interface RunningPass {
  id: string;
  planCode: string;
  expiresAt: Date;
}

export interface MovedPass {
  id: string;
  expiresAt: Date;
}

const DAY_MS = 86_400_000;
const level = (planCode: string) => PASS_LEVEL[planCode] ?? 0;
const running = (passes: RunningPass[], now: Date) => passes.filter((p) => p.expiresAt > now);
const latest = (passes: RunningPass[], now: Date) => Math.max(now.getTime(), ...passes.map((p) => p.expiresAt.getTime()));

/** Where a pass of `days` ends when bought now, and how far every lower pass moves back. */
export function placePass(passes: RunningPass[], planCode: string, days: number, now: Date): { expiresAt: Date; push: MovedPass[] } {
  const own = level(planCode);
  const live = running(passes, now);
  const start = latest(live.filter((p) => level(p.planCode) >= own), now);
  return {
    expiresAt: new Date(start + days * DAY_MS),
    push: live.filter((p) => level(p.planCode) < own).map((p) => ({ id: p.id, expiresAt: new Date(p.expiresAt.getTime() + days * DAY_MS) })),
  };
}

/** How far the passes behind `removed` move up when it is refunded: by its unused days only. */
export function removePass(passes: RunningPass[], removed: RunningPass, now: Date): MovedPass[] {
  if (removed.expiresAt <= now) return [];
  const own = level(removed.planCode);
  const others = running(passes, now).filter((p) => p.id !== removed.id);
  const before = (p: RunningPass) => level(p.planCode) > own || (level(p.planCode) === own && p.expiresAt < removed.expiresAt);
  const unused = removed.expiresAt.getTime() - latest(others.filter(before), now);
  return others.filter((p) => !before(p)).map((p) => ({ id: p.id, expiresAt: new Date(Math.max(now.getTime(), p.expiresAt.getTime() - unused)) }));
}

/** From when a pass runs, if a higher plan still runs before it; null when it waits for nothing. */
export function waitsUntil(passes: RunningPass[], pass: RunningPass, now: Date): Date | null {
  const higher = running(passes, now).filter((p) => level(p.planCode) > level(pass.planCode));
  return higher.length ? new Date(latest(higher, now)) : null;
}
