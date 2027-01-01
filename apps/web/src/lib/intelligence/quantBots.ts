import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type BotKind = 'trend' | 'dip' | 'steady' | 'range' | 'spread' | 'straddle';
export interface BotCheck { label: string; value: string; held?: boolean }
export interface BotTrade { id: string; state: 'opening' | 'open' | 'closing' | 'closed'; openedAt: string; closedAt: string | null; maxLoss: number | null; note: string | null; legs: Array<{ symbol: string; quantity: number }>; result: number | null }
export interface BotDecision { day: string; act: 'trade' | 'wait' | 'hold'; why: string; checks: BotCheck[]; at: string }
export interface Bot { kind: BotKind; on: boolean; startedAt: string | null; trades: BotTrade[]; decisions: BotDecision[] }
export interface Sums { at: string; spot: number; expiry: string; daysLeft: number; iv: number; straddle: number; range: number; strike: number; lines: Array<{ key: string; what: string; sum: string; value: string }> }
export interface QuantBotsView { allowed: true; limits: { potPct: number; openTrades: number; lossPerDay: number; lots: number; pot: number }; sums: Sums | null; bots: Bot[] }

const KEY = ['intelligence', 'quant-bots'];

/** Null where the bots are switched off or not open to this account: then the page has no such part. */
export function useQuantBots(watch = false) {
  return useQuery({
    queryKey: KEY, staleTime: 20_000, refetchInterval: watch ? 30_000 : false, retry: false,
    queryFn: async () => {
      try { const v = (await api('/quant-bots')) as QuantBotsView | { allowed: false }; return v.allowed ? v : null; }
      catch (err) { if ((err as { status?: number }).status === 404) return null; throw err; }
    },
  });
}
export function useQuantBotAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: { kind: BotKind; on: boolean } | { kind: BotKind; close: true }) => ('close' in a ? api(`/quant-bots/${a.kind}/close`, { method: 'POST' }) : api(`/quant-bots/${a.kind}`, { method: 'PUT', body: JSON.stringify({ on: a.on }) })),
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

/** `NIFTY:20270112:24300:CE` as people say it. */
export function legName(symbol: string): string {
  const [name, , strike, type] = symbol.split(':');
  return strike ? `${name} ${Number(strike).toLocaleString('en-IN')} ${type === 'CE' ? 'call' : 'put'}` : symbol;
}
