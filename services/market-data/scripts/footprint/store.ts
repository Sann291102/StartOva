import { Prisma, type PrismaClient } from '@prisma/client';
import { summarizeBar, type FootprintCoverageState, type FootprintDataKind, type FootprintLevel, type FootprintSideMethod, type FootprintStore } from '@startova/market-data';

const MINUTE_CHUNK = 200;
const COVERAGE_CHUNK = 200;

export interface StoredCoverageRow {
  exchange: string;
  symbol: string;
  instrumentType: string;
  underlying?: string | null;
  expiry?: string | null;
  strike?: number | null;
  optionType?: string | null;
  securityId?: string | null;
  displayName: string;
  lotSize?: number | null;
  tickSize: number;
  priorityTier: number;
  coverageState: FootprintCoverageState;
  coverageReason: string;
  lastTradeAt: number | null;
  lastPacketAt: number | null;
  dayVolumeExchange: number | null;
  dayVolumeRecorded: number;
}

/**
 * Bulk parameterized upsert into `FootprintMinute` using Postgres
 * `INSERT ... ON CONFLICT DO UPDATE`. Replaces N individual Prisma upserts
 * with 1 round-trip per chunk of 200 rows.
 */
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
      if (!rows.length) return;
      // Deduplicate by PK within a batch so Postgres ON CONFLICT DO UPDATE never hits
      // "cannot affect row a second time" even if a caller passes duplicate minutes.
      const deduped = [...new Map(rows.map((r) => [`${r.key}|${r.bar.time}`, r])).values()];
      for (let i = 0; i < deduped.length; i += MINUTE_CHUNK) {
        const chunk = deduped.slice(i, i + MINUTE_CHUNK);
        const values = chunk.map(({ key, bar }) => {
          const sep = key.indexOf(':');
          const exchange = key.slice(0, sep);
          const symbol = key.slice(sep + 1);
          const { totalVolume, delta } = summarizeBar(bar);
          const sideMethod = bar.sideMethod ?? 'ESTIMATED_TICK_RULE';
          const dataKind = bar.dataKind ?? 'REALTIME_RECORDED';
          return Prisma.sql`(
            ${source},
            ${exchange},
            ${symbol},
            ${new Date(bar.time)},
            ${bar.open},
            ${bar.high},
            ${bar.low},
            ${bar.close},
            ${JSON.stringify(bar.levels)}::jsonb,
            ${sideMethod},
            ${dataKind},
            ${totalVolume},
            ${delta},
            ${bar.openInterest ?? null}::integer,
            ${bar.oiDelta ?? null}::integer,
            ${bar.tradeCount ?? 0}::integer,
            CURRENT_TIMESTAMP
          )`;
        });
        await prisma.$executeRaw(Prisma.sql`
          INSERT INTO "FootprintMinute" (
            "source", "exchange", "symbol", "minute",
            "open", "high", "low", "close", "levels",
            "sideMethod", "dataKind", "totalVolume", "delta",
            "openInterest", "oiDelta", "tradeCount", "updatedAt"
          )
          VALUES ${Prisma.join(values)}
          ON CONFLICT ("source", "exchange", "symbol", "minute") DO UPDATE SET
            "open" = EXCLUDED."open",
            "high" = EXCLUDED."high",
            "low" = EXCLUDED."low",
            "close" = EXCLUDED."close",
            "levels" = EXCLUDED."levels",
            "sideMethod" = EXCLUDED."sideMethod",
            "dataKind" = EXCLUDED."dataKind",
            "totalVolume" = EXCLUDED."totalVolume",
            "delta" = EXCLUDED."delta",
            "openInterest" = EXCLUDED."openInterest",
            "oiDelta" = EXCLUDED."oiDelta",
            "tradeCount" = EXCLUDED."tradeCount",
            "updatedAt" = CURRENT_TIMESTAMP
        `);
      }
    },
  };
}

/** Bulk parameterized upsert into `FootprintInstrument` catalog/coverage table. */
export async function saveFootprintCoverage(prisma: PrismaClient, source: string, rows: readonly StoredCoverageRow[]): Promise<void> {
  if (!rows.length) return;
  const deduped = [...new Map(rows.map((r) => [`${r.exchange}:${r.symbol}`, r])).values()];
  for (let i = 0; i < deduped.length; i += COVERAGE_CHUNK) {
    const chunk = deduped.slice(i, i + COVERAGE_CHUNK);
    const values = chunk.map((r) =>
      Prisma.sql`(
        ${source},
        ${r.exchange},
        ${r.symbol},
        ${r.instrumentType},
        ${r.underlying ?? null},
        ${r.expiry ? new Date(`${r.expiry}T00:00:00.000Z`) : null}::date,
        ${r.strike ?? null}::numeric,
        ${r.optionType ?? null},
        ${r.securityId ?? null},
        ${r.displayName},
        ${r.lotSize ?? null}::integer,
        ${r.tickSize},
        ${r.priorityTier}::integer,
        ${r.coverageState},
        ${r.coverageReason},
        ${r.lastTradeAt ? new Date(r.lastTradeAt) : null}::timestamp,
        ${r.lastPacketAt ? new Date(r.lastPacketAt) : null}::timestamp,
        ${r.dayVolumeExchange ?? null}::integer,
        ${r.dayVolumeRecorded}::integer,
        CURRENT_TIMESTAMP
      )`,
    );
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "FootprintInstrument" (
        "source", "exchange", "symbol", "instrumentType", "underlying",
        "expiry", "strike", "optionType", "securityId", "displayName",
        "lotSize", "tickSize", "priorityTier", "coverageState", "coverageReason",
        "lastTradeAt", "lastPacketAt", "dayVolumeExchange", "dayVolumeRecorded", "updatedAt"
      )
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("source", "exchange", "symbol") DO UPDATE SET
        "instrumentType" = EXCLUDED."instrumentType",
        "underlying" = EXCLUDED."underlying",
        "expiry" = EXCLUDED."expiry",
        "strike" = EXCLUDED."strike",
        "optionType" = EXCLUDED."optionType",
        "securityId" = EXCLUDED."securityId",
        "displayName" = EXCLUDED."displayName",
        "lotSize" = EXCLUDED."lotSize",
        "tickSize" = EXCLUDED."tickSize",
        "priorityTier" = EXCLUDED."priorityTier",
        "coverageState" = EXCLUDED."coverageState",
        "coverageReason" = EXCLUDED."coverageReason",
        "lastTradeAt" = EXCLUDED."lastTradeAt",
        "lastPacketAt" = EXCLUDED."lastPacketAt",
        "dayVolumeExchange" = EXCLUDED."dayVolumeExchange",
        "dayVolumeRecorded" = EXCLUDED."dayVolumeRecorded",
        "updatedAt" = CURRENT_TIMESTAMP
    `);
  }
}
