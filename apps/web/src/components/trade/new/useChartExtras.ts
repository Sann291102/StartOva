'use client';

import { useEffect, useMemo } from 'react';
import type { TimelineMark, Vela } from '@luxalgo/vela';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { readCssToken } from '@/lib/charts/vela/theme';
import { useCandles } from '@/lib/hooks/useCandles';
import { useSettingsStore } from '@/lib/store/settingsStore';
import type { ChartTimeframe } from '@/lib/store/workspaceStore';
import { TIMES, weekly } from '@/lib/trade/charts';

interface ChartEvent { id: string; kind: 'MEETING' | 'NEWS'; at: string; title: string; source: string; url: string | null }

const KINDS = { MEETING: { letter: 'M', group: 'meetings', label: 'Board meetings', name: 'Board meeting', token: '--accent' }, NEWS: { letter: 'N', group: 'news', label: 'News', name: 'News', token: '--amber' } } as const;
/** A meeting has a day and no hour, so it stands at the opening. */
const momentOf = (e: ChartEvent) => Date.parse(e.kind === 'MEETING' ? `${e.at}T09:15:00+05:30` : e.at);
const dayText = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Board meetings and news of the stock under the candle of their day. Null while they are read, or when they cannot be. */
export function useChartEvents(chart: Vela | null, symbol: string | null) {
  const answer = useQuery({ queryKey: ['chart', 'events', symbol], queryFn: () => api(`/markets/events/${encodeURIComponent(symbol!)}`) as Promise<{ events: ChartEvent[] }>, enabled: !!symbol, staleTime: 5 * 60_000, retry: false });
  const events = symbol ? answer.data?.events : undefined;
  useEffect(() => {
    if (!chart || !events) return undefined;
    for (const k of Object.values(KINDS)) chart.marks.defineGroup({ id: k.group, label: k.label });
    chart.marks.set(events.flatMap((e): TimelineMark[] => {
      const time = momentOf(e), k = KINDS[e.kind];
      if (!Number.isFinite(time)) return [];
      return [{ id: e.id, time, title: k.name, tooltip: `${k.name}, ${dayText(time)}`, group: k.group, glyph: { shape: 'circle', color: readCssToken(k.token), letter: k.letter }, content: { panel: { items: [{ type: 'text', text: e.title }, { type: 'text', text: dayText(time) }, { type: 'text', text: e.kind === 'MEETING' ? 'From the NSE calendar' : `From ${e.source}` }] } } }];
    }));
    return () => { try { chart.marks.clear(); } catch { /* the chart is being taken down */ } };
  }, [chart, events]);
  return { count: events?.length ?? null, failed: answer.isError };
}

export const useChartStyle = () => useSettingsStore((s) => s.prefs.charts.style);

/** The second instrument of a comparison, with candles as long as those of the chart. */
export function useCompare(symbol: string | null, time: ChartTimeframe) {
  const { interval, days } = TIMES[time];
  const { candles, status } = useCandles(symbol ?? '', interval, days);
  const compare = useMemo(() => (symbol && candles?.length ? { symbol, candles: time === '1W' ? weekly(candles) : candles } : null), [symbol, candles, time]);
  return { compare, missing: !!symbol && status === 'unavailable' };
}

/** The chart as a picture with its name, its time and who drew it. */
export function savePicture(chart: Vela, name: string, time: string): boolean {
  const drawn = chart.renderer.screenshotCanvas();
  if (!drawn) return false;
  const scale = window.devicePixelRatio || 1, band = Math.round(30 * scale), pad = 10 * scale;
  const canvas = document.createElement('canvas');
  canvas.width = drawn.width;
  canvas.height = drawn.height + band * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.fillStyle = readCssToken('--bg');
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(drawn, 0, band);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = readCssToken('--text');
  ctx.font = `600 ${13 * scale}px system-ui, sans-serif`;
  ctx.fillText(`${name}, ${time}`, pad, band / 2);
  ctx.font = `${12 * scale}px system-ui, sans-serif`;
  ctx.fillText(`StartOva, ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}`, pad, canvas.height - band / 2);
  ctx.textAlign = 'right';
  ctx.fillText('Charts by Vela', canvas.width - pad, canvas.height - band / 2);
  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = `${`${name} ${time}`.replace(/[^A-Za-z0-9]+/g, '-')}.png`;
  link.click();
  return true;
}
