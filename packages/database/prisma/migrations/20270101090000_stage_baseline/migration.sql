-- The moving pictures of StartOva Intelligence: the day before and the usual volume of each stock.
-- Additive only: one new table, no change to existing ones.

-- CreateTable
CREATE TABLE "StageBaseline" (
    "symbol" TEXT NOT NULL,
    "session" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "usual" JSONB NOT NULL,
    "sessions" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StageBaseline_pkey" PRIMARY KEY ("symbol")
);
