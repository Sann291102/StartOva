-- Footprint: sold and bought volume at each price, per stock, exchange and minute.
-- Additive only: one new table, no change to existing ones.

-- CreateTable
CREATE TABLE "FootprintMinute" (
    "source" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "minute" TIMESTAMP(3) NOT NULL,
    "open" DECIMAL(14,4) NOT NULL,
    "high" DECIMAL(14,4) NOT NULL,
    "low" DECIMAL(14,4) NOT NULL,
    "close" DECIMAL(14,4) NOT NULL,
    "levels" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FootprintMinute_pkey" PRIMARY KEY ("source","exchange","symbol","minute")
);
