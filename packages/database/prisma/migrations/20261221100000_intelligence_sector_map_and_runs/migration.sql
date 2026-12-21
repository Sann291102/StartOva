-- StartOva Intelligence: stock-to-sector map and pipeline run log.
-- Additive only: two new tables, no change to existing ones.

-- CreateTable
CREATE TABLE "StockSector" (
    "symbol" TEXT NOT NULL,
    "sector" TEXT NOT NULL,
    "industry" TEXT,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockSector_pkey" PRIMARY KEY ("symbol")
);

-- CreateTable
CREATE TABLE "IntelligenceRun" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "marketOpen" BOOLEAN NOT NULL,
    "candleAt" TIMESTAMP(3),
    "stage" TEXT,
    "stages" JSONB NOT NULL,
    "outcome" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "IntelligenceRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockSector_sector_idx" ON "StockSector"("sector");

-- CreateIndex
CREATE UNIQUE INDEX "IntelligenceRun_runId_key" ON "IntelligenceRun"("runId");

-- CreateIndex
CREATE INDEX "IntelligenceRun_startedAt_idx" ON "IntelligenceRun"("startedAt");

-- CreateIndex
CREATE INDEX "IntelligenceRun_status_startedAt_idx" ON "IntelligenceRun"("status", "startedAt");
