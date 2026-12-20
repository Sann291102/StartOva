-- StartOva Intelligence milestone 4: customer pins from the evidence panel.
-- Additive only: one new table.

-- CreateTable
CREATE TABLE "IntelligencePin" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntelligencePin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IntelligencePin_userId_createdAt_idx" ON "IntelligencePin"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntelligencePin_userId_symbol_key" ON "IntelligencePin"("userId", "symbol");
