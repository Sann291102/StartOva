-- Additive. The candles themselves go into "Candle", which is there already.
CREATE TABLE "DailyHistoryState" (
    "symbol" TEXT NOT NULL,
    "readFor" TEXT,
    "bars" INTEGER NOT NULL DEFAULT 0,
    "firstBar" TIMESTAMP(3),
    "lastBar" TIMESTAMP(3),
    "reason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyHistoryState_pkey" PRIMARY KEY ("symbol")
);
