-- Additive: an alert may stand on a line the person drew. "value" is then the price of the line at "lineFrom".
ALTER TABLE "PriceAlert" ADD COLUMN "lineFrom" TIMESTAMP(3),
ADD COLUMN "lineStep" DOUBLE PRECISION,
ADD COLUMN "lineMinutes" INTEGER;

-- Board meetings, kept because the exchange lists the coming ones only.
CREATE TABLE "CompanyEvent" (
    "symbol" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "company" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyEvent_pkey" PRIMARY KEY ("symbol","day","purpose")
);

-- The news of one stock.
CREATE INDEX "NewsEvent_symbols_idx" ON "NewsEvent" USING GIN ("symbols");
