/**
 * Which trade a setup belongs to, as a link carries it. Apart from the drawing (`setup.ts`),
 * because every list with a link to a chart needs this and none of them needs the chart.
 */
export type SetupRef = { kind: 'order' | 'position' | 'intent' | 'brain'; id: string };
const REF = /^(order|position|intent|brain):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function readSetupRef(value: string | null): SetupRef | null {
  const m = REF.exec(value ?? '');
  return m ? { kind: m[1]!.toLowerCase() as SetupRef['kind'], id: m[2]!.toLowerCase() } : null;
}
export const setupParam = (r: SetupRef): string => `${r.kind}:${r.id}`;
