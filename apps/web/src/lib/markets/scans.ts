/**
 * The conditions of a scan as the page keeps them: one text per condition,
 * "least:most", in the address. The server checks them again.
 */
export interface ScanConditions {
  sector?: string;
  listId?: string;
  priceMin?: number;
  priceMax?: number;
  changeMin?: number;
  changeMax?: number;
  valueMin?: number;
  valueMax?: number;
  gapMin?: number;
  gapMax?: number;
  rangeMin?: number;
  rangeMax?: number;
}

export const FIGURES = [
  { key: 'price', label: 'Price, ₹', choices: [[':100', 'Up to 100'], ['100:500', '100 to 500'], ['500:1000', '500 to 1,000'], ['1000:5000', '1,000 to 5,000'], ['5000:', '5,000 or more']] },
  { key: 'change', label: 'Change today', choices: [['5:', '5% or more'], ['2:', '2% or more'], ['1:', '1% or more'], ['0:', '0% or more'], [':0', '0% or less'], [':-1', '−1% or less'], [':-2', '−2% or less'], [':-5', '−5% or less']] },
  { key: 'value', label: 'Traded value', choices: [['50:', '₹50 crore or more'], ['100:', '₹100 crore or more'], ['500:', '₹500 crore or more'], ['1000:', '₹1,000 crore or more']] },
  { key: 'gap', label: 'Gap at open', choices: [['2:', '2% or more above'], ['1:', '1% or more above'], [':-1', '1% or more below'], [':-2', '2% or more below']] },
  { key: 'range', label: "Place in day's range", choices: [['80:', 'Near the high'], ['50:', 'Upper half'], [':50', 'Lower half'], [':20', 'Near the low']] },
] as const;
type Figure = (typeof FIGURES)[number]['key'];

/** What is true of a stock today. None of them says what to do. */
export const READY: ReadonlyArray<{ name: string; is: Partial<Record<Figure, string>> }> = [
  { name: 'Rose 2% or more', is: { change: '2:' } },
  { name: 'Fell 2% or more', is: { change: ':-2' } },
  { name: 'Opened higher and stayed near the high', is: { gap: '1:', range: '80:' } },
  { name: 'Opened lower and stayed near the low', is: { gap: ':-1', range: ':20' } },
  { name: 'Most money traded', is: { value: '1000:' } },
];

export function readConditions(params: { get(key: string): string | null }): ScanConditions {
  const c: Record<string, string | number> = {};
  const [sector, list] = [params.get('sector'), params.get('list')];
  if (sector) c.sector = sector;
  if (list) c.listId = list;
  for (const { key } of FIGURES) {
    const [, least, most] = /^(-?\d+(?:\.\d+)?)?:(-?\d+(?:\.\d+)?)?$/.exec(params.get(key) ?? '') ?? [];
    if (least !== undefined) c[`${key}Min`] = Number(least);
    if (most !== undefined) c[`${key}Max`] = Number(most);
  }
  return c;
}

/** The same conditions back as an address; what is not set is taken out of it. */
export function writeConditions(c: ScanConditions): Record<string, string | null> {
  const address: Record<string, string | null> = { sector: c.sector ?? null, list: c.listId ?? null };
  for (const { key } of FIGURES) {
    const [least, most] = [c[`${key}Min`], c[`${key}Max`]];
    address[key] = least === undefined && most === undefined ? null : `${least ?? ''}:${most ?? ''}`;
  }
  return address;
}

/** "3:7" that no choice names, in words. */
export function inWords(value: string): string {
  const [least, most] = value.split(':');
  return least && most ? `${least} to ${most}` : least ? `${least} or more` : `${most} or less`;
}
