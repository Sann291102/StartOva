import { buildOptionSymbol } from '@/lib/oms';
import { resolveExpiry } from '@/lib/options/expiry';
import { readSetupRef, type SetupRef } from './setup-ref';

/**
 * What `/trade` shows, read from its address. Reload, Back, a sent link and Tara
 * all use the same words, so the page can never show something else than it says.
 */
export type TradeView = 'charts' | 'technicals' | 'optionChain' | 'details';

export const TRADE_VIEWS: ReadonlyArray<{ value: TradeView; label: string }> = [
  { value: 'charts', label: 'Chart' },
  { value: 'technicals', label: 'Technicals' },
  { value: 'optionChain', label: 'Option chain' },
  { value: 'details', label: 'Details' },
];

export const CHART_PAGES = ['replay', 'several', 'tools'] as const;
export type ChartPage = (typeof CHART_PAGES)[number];

export interface TradeContract {
  strike: number;
  type: 'CE' | 'PE';
  /** ISO day, or null when the address names no real expiry: then nothing can be looked up or ordered. */
  expiry: string | null;
  expiryLabel: string;
  /** Null when the expiry is not known; never a guess. */
  daysLeft: number | null;
  /** The name the order engine knows it by. Null without a real expiry. */
  orderSymbol: string | null;
}

export interface TradeAddress {
  symbol: string;
  view: TradeView;
  contract: TradeContract | null;
  side: 'BUY' | 'SELL' | null;
  strategy: string | null;
  /** The agent's trade whose setup is drawn. */
  setup: SetupRef | null;
  /** The order page of a phone. */
  ordering: boolean;
  /** The page that chooses the layout. */
  layouts: boolean;
  /** A page of the chart itself: a replay, several charts, or its tools. */
  page: ChartPage | null;
  /** The second instrument on the chart. */
  compare: string | null;
}

const SYMBOL = /^[A-Z0-9&_.\-/ ]{1,40}$/i;
/** Older words for the same place. */
const VIEW_WORDS: Record<string, TradeView> = { markets: 'details', depth: 'details', chart: 'charts' };

export function readTrade(params: { get(name: string): string | null }, now: number = Date.now()): TradeAddress {
  const asked = params.get('symbol')?.trim();
  const symbol = asked && SYMBOL.test(asked) ? asked : 'NIFTY';
  const v = params.get('view') ?? '';
  const view = TRADE_VIEWS.find((x) => x.value === v)?.value ?? VIEW_WORDS[v] ?? 'charts';
  const strike = Number(params.get('strike'));
  const type = params.get('type');
  let contract: TradeContract | null = null;
  if (Number.isFinite(strike) && strike > 0 && (type === 'CE' || type === 'PE')) {
    const day = params.get('expiry') ?? '';
    const known = resolveExpiry(day, now);
    contract = {
      strike,
      type,
      expiry: known ? day : null,
      expiryLabel: known?.label ?? 'expiry not known',
      daysLeft: known?.days ?? null,
      orderSymbol: known ? buildOptionSymbol(symbol, day, strike, type) : null,
    };
  }
  const action = params.get('action');
  const second = params.get('compare')?.trim().toUpperCase();
  return {
    symbol,
    view,
    contract,
    side: action === 'buy' ? 'BUY' : action === 'sell' ? 'SELL' : null,
    strategy: params.get('strategy'),
    setup: readSetupRef(params.get('setup')),
    ordering: params.get('order') === '1',
    layouts: params.get('layouts') === '1',
    page: contract ? null : (CHART_PAGES.find((p) => p === params.get('open')) ?? null),
    compare: !contract && second && SYMBOL.test(second) && second !== symbol ? second : null,
  };
}

export const strikeText = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** "NIFTY 24 Dec 9,000 Call". */
export const contractTitle = (symbol: string, c: Pick<TradeContract, 'strike' | 'type' | 'expiryLabel'>) =>
  `${symbol} ${c.expiryLabel} ${strikeText(c.strike)} ${c.type === 'CE' ? 'Call' : 'Put'}`;
