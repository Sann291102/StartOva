import type { PrismaClient } from '@prisma/client';
import { summarizeBar, type FootprintDataKind, type FootprintLevel, type FootprintSideMethod, type FootprintStore } from '@startova/market-data';

const CHUNK = 100;

/** Rows of one source in `FootprintMinute`. */
export function prismaFootprintStore(prisma: PrismaClient, source: string): FootprintStore {
  return {
    async load(from) {
      const rows = await prisma.footprintMinute.findMany({ where: { source, minute: { gte: new Date(from) } } });
      return rows.map((r) => ({
        key: `${r.exchange}:${r.symbol}`,
        bar: {
          time: r.minute.getTime(),
          open: Number(r.open),
          high: Number(r.high),
          low: Number(r.low),
          close: Number(r.close),
          levels: r.levels as unknown as FootprintLevel[],
          sideMethod: r.sideMethod as FootprintSideMethod,
          dataKind: r.dataKind as FootprintDataKind,
          ...(r.openInterest !== null ? { openInterest: r.openInterest } : {}),
          ...(r.oiDelta !== null ? { oiDelta: r.oiDelta } : {}),
          ...(r.tradeCount !== null ? { tradeCount: r.tradeCount } : {}),
        },
      }));
    },
    async save(rows) {
      for (let i = 0; i < rows.length; i += CHUNK) {
        await prisma.$transaction(
          rows.slice(i, i + CHUNK).map(({ key, bar }) => {
            const sep = key.indexOf(':');
            const exchange = key.slice(0, sep);
            const symbol = key.slice(sep + 1);
            const { totalVolume, delta } = summarizeBar(bar);
            const id = { source, exchange, symbol, minute: new Date(bar.time) };
            const data = {
              open: bar.open,
              high: bar.high,
              low: bar.low,
              close: bar.close,
              levels: bar.levels as unknown as object[],
              sideMethod: bar.sideMethod ?? 'ESTIMATED_TICK_RULE',
              dataKind: bar.dataKind ?? 'REALTIME_RECORDED',
              totalVolume,
              delta,
              openInterest: bar.openInterest ?? null,
              oiDelta: bar.oiDelta ?? null,
              tradeCount: bar.tradeCount ?? 0,
            };
            return prisma.footprintMinute.upsert({ where: { source_exchange_symbol_minute: id }, create: { ...id, ...data }, update: data });
          }),
        );
      }
    },
  };
}
