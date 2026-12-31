-- What the footprint recorder collects (one row), what people opened, and three facts
-- of a recorded minute. Additive only: no row that exists is changed.

-- AlterTable
ALTER TABLE "FootprintMinute"
    ADD COLUMN "bid" DECIMAL(14,4),
    ADD COLUMN "ask" DECIMAL(14,4),
    ADD COLUMN "missedVolume" INTEGER;

-- CreateTable
CREATE TABLE "FootprintSetting" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "futures" BOOLEAN NOT NULL DEFAULT true,
    "options" BOOLEAN NOT NULL DEFAULT true,
    "shares" BOOLEAN NOT NULL DEFAULT true,
    "shareList" TEXT[],
    "indexStrikes" INTEGER NOT NULL,
    "indexExpiries" INTEGER NOT NULL,
    "stockStrikes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FootprintSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FootprintRequest" (
    "userId" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FootprintRequest_pkey" PRIMARY KEY ("userId","exchange","symbol")
);

-- CreateIndex
CREATE INDEX "FootprintRequest_requestedAt_idx" ON "FootprintRequest"("requestedAt");

-- AddForeignKey
ALTER TABLE "FootprintRequest" ADD CONSTRAINT "FootprintRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
