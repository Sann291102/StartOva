import { parseOptionSymbol, type OrderAttribution, type PositionDto } from '@/lib/oms';
import { setupParam, type SetupRef } from '@/lib/trade/setup-ref';

/** The chart of what was traded; an option opens as that contract. With `setup`, Tara draws the setup of that trade there. */
export function chartHref(symbol: string, setup?: SetupRef | null): string {
  const o = parseOptionSymbol(symbol);
  return `/trade?${new URLSearchParams(o ? { symbol: o.underlying, strike: String(o.strike), type: o.optionType, expiry: o.expiryIso } : { symbol })}${setup ? `&setup=${encodeURIComponent(setupParam(setup))}` : ''}`;
}

/** The chart of an order: with its setup when an agent placed it, or when StartOva closed what an agent held. */
export const orderChart = (orderId: string, symbol: string, o: Pick<OrderAttribution, 'source' | 'closedBySystem'>): string => chartHref(symbol, o.source === 'AGENT' || o.closedBySystem ? { kind: 'order', id: orderId } : null);
/** The chart of an open position: with its setup when an agent manages it. */
export const positionChart = (p: Pick<PositionDto, 'id' | 'symbol' | 'agent'>): string => chartHref(p.symbol, p.agent ? { kind: 'position', id: p.id } : null);
