/**
 * Every name one security is tracked under, by `segment:securityId`.
 *
 * The bridge keeps an older name beside the current one (ZOMATO beside
 * ETERNAL), and both carry the same security id. A plain Map from the id kept
 * only the last name, so every tick went to ZOMATO and ETERNAL never had a
 * price. A tick belongs to all names of its security.
 */
export function namesBySecurity<T extends { exchangeSegment: string; securityId: string }>(instruments: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const m of instruments) {
    const key = `${m.exchangeSegment}:${m.securityId}`;
    const names = out.get(key);
    if (names) names.push(m);
    else out.set(key, [m]);
  }
  return out;
}

/**
 * Gives a name without a stored price the stored price of its other name, so a
 * restart outside market hours does not leave one of them blank until the next
 * session. `keyOf` is the key of the recovery file. Never changes a stored one.
 */
export function shareStoredPrices<T extends { exchangeSegment: string; securityId: string }>(document: unknown, instruments: readonly T[], keyOf: (m: T) => string): unknown {
  const quotes = (document as { quotes?: Record<string, { ltp?: unknown } | undefined> } | null)?.quotes;
  if (!quotes || typeof quotes !== 'object') return document;
  const more: Record<string, unknown> = {};
  for (const names of namesBySecurity(instruments).values()) {
    if (names.length < 2) continue;
    const from = names.map((m) => quotes[keyOf(m)]).find((q) => q?.ltp != null);
    if (from) for (const m of names) if (quotes[keyOf(m)]?.ltp == null) more[keyOf(m)] = from;
  }
  return { ...(document as object), quotes: { ...quotes, ...more } };
}

/**
 * Whether a row of Dhan's instrument master is a company's share.
 *
 * Dhan marks shares 'ES'. For some days it marks a single company 'Other'
 * (BOSCHLTD on 2026-12-25), the mark it also gives gold bonds and
 * the exchange's test symbols, and the bridge then lost that stock without a
 * price or a place on the map. So 'Other' counts only in the EQ series and only
 * for a symbol StartOva names itself.
 */
export function isShareRow(row: { tradingSymbol: string; instrumentType?: string | null; series?: string | null }, named: ReadonlySet<string>): boolean {
  if (row.instrumentType === 'ES') return true;
  return row.instrumentType === 'Other' && row.series === 'EQ' && named.has(row.tradingSymbol.toUpperCase());
}

/**
 * The stocks the exchange trades futures on now, from the same master.
 *
 * The bridge used a fixed list from July 2026. NSE changes the list through the
 * year, so by December fifteen of its stocks were missing from every page and
 * nothing said so. The master carries every listed future, so it is asked
 * instead. The exchange's test symbols are left out.
 */
export function stocksWithFutures(
  rows: readonly { exchangeSegment: string; instrument?: string | null; tradingSymbol: string; expiryDate?: Date | null }[],
  underlyingOf: (tradingSymbol: string) => string | null,
  now: number,
): string[] {
  const out = new Set<string>();
  // A contract still counts on the day it expires.
  const from = now - 24 * 60 * 60_000;
  for (const r of rows) {
    if (r.exchangeSegment !== 'NSE_FNO' || r.instrument !== 'FUTSTK' || !r.expiryDate || r.expiryDate.getTime() < from) continue;
    const name = underlyingOf(r.tradingSymbol);
    if (name && !name.endsWith('NSETEST')) out.add(name);
  }
  return Array.from(out).sort();
}
