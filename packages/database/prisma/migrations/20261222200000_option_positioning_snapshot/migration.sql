-- CreateTable
CREATE TABLE "OptionPositioningSnapshot" (
    "id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "expiry" TEXT NOT NULL,
    "chainAt" TIMESTAMP(3) NOT NULL,
    "spot" DOUBLE PRECISION,
    "totalCallOi" DOUBLE PRECISION NOT NULL,
    "totalPutOi" DOUBLE PRECISION NOT NULL,
    "prevCallOi" DOUBLE PRECISION,
    "prevPutOi" DOUBLE PRECISION,
    "callVolume" DOUBLE PRECISION NOT NULL,
    "putVolume" DOUBLE PRECISION NOT NULL,
    "pcrOi" DOUBLE PRECISION,
    "pcrVolume" DOUBLE PRECISION,
    "maxPain" DOUBLE PRECISION,
    "maxCallOiStrike" DOUBLE PRECISION,
    "maxPutOiStrike" DOUBLE PRECISION,
    "strikeCount" INTEGER NOT NULL,
    "strikes" JSONB NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptionPositioningSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OptionPositioningSnapshot_symbol_tradingDate_key" ON "OptionPositioningSnapshot"("symbol", "tradingDate");

-- CreateIndex
CREATE INDEX "OptionPositioningSnapshot_tradingDate_idx" ON "OptionPositioningSnapshot"("tradingDate");
