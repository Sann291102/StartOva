-- StartOva Intelligence milestone 3: zone store and latest structure evidence.
-- Additive only: two new tables, nothing existing is touched.

-- CreateTable
CREATE TABLE "StructureZone" (
    "id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "timeframe" TEXT NOT NULL DEFAULT '5m',
    "kind" TEXT NOT NULL,
    "top" DECIMAL(14,4) NOT NULL,
    "bottom" DECIMAL(14,4) NOT NULL,
    "formedAt" TIMESTAMP(3) NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "touches" INTEGER NOT NULL DEFAULT 0,
    "brokenAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StructureZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StructureSnapshot" (
    "symbol" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "lastClosedAt" TIMESTAMP(3),
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "StructureSnapshot_pkey" PRIMARY KEY ("symbol")
);

-- CreateIndex
CREATE INDEX "StructureZone_symbol_status_idx" ON "StructureZone"("symbol", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StructureZone_symbol_timeframe_kind_formedAt_ruleVersion_key" ON "StructureZone"("symbol", "timeframe", "kind", "formedAt", "ruleVersion");

