-- StartOva Intelligence market stage: the latest session's closed 5-minute candles per stock.
-- Additive only: one new table, no change to existing ones.

-- CreateTable
CREATE TABLE "StageSession" (
    "symbol" TEXT NOT NULL,
    "session" TEXT NOT NULL,
    "lastClosedAt" TIMESTAMP(3) NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL,
    "bars" JSONB NOT NULL,

    CONSTRAINT "StageSession_pkey" PRIMARY KEY ("symbol")
);
