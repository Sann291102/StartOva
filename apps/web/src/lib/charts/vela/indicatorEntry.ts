/**
 * One indicator as it is kept for a chart: its type, and the settings that are not the
 * usual ones. "rsi" is a plain RSI; "sma@length=200" is the 200-bar average. Without the
 * settings a kept 200-bar average came back as the usual 20-bar one, under the same name.
 */
interface Handle {
  nativeType?: string;
  inputs: ReadonlyArray<{ key: string; type: string; defval?: unknown }>;
  inputValues(): Record<string, unknown>;
}
export type Inputs = Record<string, string | number>;

/** Numbers and choices. Colours belong to the theme and are not kept. */
const KEPT = ['int', 'float', 'string'];
const PLAIN = /^[\w .()#%-]{1,40}$/;

export function entryOf(handle: Handle): string {
  const type = handle.nativeType ?? '';
  const values = handle.inputValues();
  const changed = handle.inputs
    .filter((i) => KEPT.includes(i.type) && values[i.key] !== undefined && values[i.key] !== i.defval && PLAIN.test(String(values[i.key])))
    .map((i) => `${i.key}=${String(values[i.key])}`);
  return changed.length ? `${type}@${changed.join(',')}` : type;
}

export function fromEntry(entry: string): { type: string; inputs?: Inputs } {
  const [type = '', settings] = entry.split('@');
  if (!settings) return { type };
  const inputs: Inputs = {};
  for (const pair of settings.split(',')) {
    const [key, value] = pair.split('=');
    if (key && value !== undefined && PLAIN.test(value)) inputs[key] = value !== '' && Number.isFinite(Number(value)) ? Number(value) : value;
  }
  return { type, inputs };
}
