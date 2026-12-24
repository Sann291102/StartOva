/** The six groups of Research (boards "Research-…"). */
export const GROUPS = [
  { key: 'summary', label: 'Summary' },
  { key: 'price', label: 'Price and structure' },
  { key: 'options', label: 'Options' },
  { key: 'financials', label: 'Financials' },
  { key: 'people', label: 'People and peers' },
  { key: 'notes', label: 'News and notes' },
] as const;
export type Group = (typeof GROUPS)[number]['key'];

/** Where each of the 17 older sections lives now, so an old address still opens the right place. */
const OLD: Record<string, { group: Group; view?: string }> = {
  overview: { group: 'summary' },
  signals: { group: 'summary' },
  ai: { group: 'summary' },
  technicals: { group: 'price' },
  structure: { group: 'price', view: 'structure' },
  ratios: { group: 'financials', view: 'ratios' },
  history: { group: 'financials', view: 'time' },
  earnings: { group: 'financials', view: 'earnings' },
  valuation: { group: 'financials', view: 'valuation' },
  ownership: { group: 'people' },
  peers: { group: 'people' },
  graph: { group: 'people' },
  news: { group: 'notes' },
  analyst: { group: 'notes' },
  saved: { group: 'notes' },
};

export function place(section: string | null, view: string | null): { group: Group; view: string | null } {
  const group = GROUPS.find((g) => g.key === section)?.key;
  if (group) return { group, view };
  const old = section ? OLD[section] : undefined;
  return { group: old?.group ?? 'summary', view: view ?? old?.view ?? null };
}
