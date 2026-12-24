import type { PrismaClient } from '@prisma/client';
import type { FootprintLevel, FootprintStore } from '@startova/market-data';

const CHUNK = 100;

/** Rows of one source in `FootprintMinute`. */
export function prismaFootprintStore(prisma: PrismaClient, source: string): FootprintStore {
  return {
    async load(from) {
      const rows = await prisma.footprintMinute.findMany({ where: { source, minute: { gte: new Date(from) } } });
      return rows.map((r) => ({
        key: `${r.exchange}:${r.symbol}`,
        bar: { time: r.minute.getTime(), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close), levels: r.levels as unknown as FootprintLevel[] },
      }));
    },
    async save(rows) {
      for (let i = 0; i < rows.length; i += CHUNK) {
        await prisma.$transaction(
          rows.slice(i, i + CHUNK).map(({ key, bar }) => {
            const [exchange, symbol] = key.split(':') as [string, string];
            const id = { source, exchange, symbol, minute: new Date(bar.time) };
            const data = { open: bar.open, high: bar.high, low: bar.low, close: bar.close, levels: bar.levels as unknown as object[] };
            return prisma.footprintMinute.upsert({ where: { source_exchange_symbol_minute: id }, create: { ...id, ...data }, update: data });
          }),
        );
      }
    },
  };
}
