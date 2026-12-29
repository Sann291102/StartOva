-- Expand FootprintMinute with additive data-integrity and F&O columns,
-- and add FootprintInstrument catalog/coverage table.
-- Additive only: preserves all existing FootprintMinute rows.
-- Legacy rows get dataKind = 'UNKNOWN' (never falsely classified as REALTIME_RECORDED)
-- and nullable totals/delta/tradeCount so zero is never fabricated for historical rows.

-- AlterTable
ALTER TABLE "FootprintMinute"
    ADD COLUMN "sideMethod" TEXT NOT NULL DEFAULT 'ESTIMATED_TICK_RULE',
    ADD COLUMN "dataKind" TEXT NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN "totalVolume" INTEGER,
    ADD COLUMN "delta" INTEGER,
    ADD COLUMN "openInterest" INTEGER,
    ADD COLUMN "oiDelta" INTEGER,
    ADD COLUMN "tradeCount" INTEGER;

-- CreateIndex
CREATE INDEX "FootprintMinute_minute_idx" ON "FootprintMinute"("minute");

-- CreateTable
CREATE TABLE "FootprintInstrument" (
    "source" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "instrumentType" TEXT NOT NULL,
    "underlying" TEXT,
    "expiry" DATE,
    "strike" DECIMAL(14,4),
    "optionType" TEXT,
    "securityId" TEXT,
    "displayName" TEXT NOT NULL,
    "lotSize" INTEGER,
    "tickSize" DECIMAL(10,4) NOT NULL,
    "priorityTier" INTEGER NOT NULL DEFAULT 4,
    "coverageState" TEXT NOT NULL DEFAULT 'SUBSCRIBED_NO_TICKS',
    "coverageReason" TEXT NOT NULL DEFAULT '',
    "lastTradeAt" TIMESTAMP(3),
    "lastPacketAt" TIMESTAMP(3),
    "dayVolumeExchange" INTEGER,
    "dayVolumeRecorded" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FootprintInstrument_pkey" PRIMARY KEY ("source","exchange","symbol")
);

-- CreateIndex
CREATE INDEX "FootprintInstrument_source_instrumentType_coverageState_idx" ON "FootprintInstrument"("source", "instrumentType", "coverageState");

-- CreateIndex
CREATE INDEX "FootprintInstrument_source_underlying_expiry_idx" ON "FootprintInstrument"("source", "underlying", "expiry");
