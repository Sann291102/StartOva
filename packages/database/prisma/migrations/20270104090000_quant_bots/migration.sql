-- CreateTable
CREATE TABLE "QuantBot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "on" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuantBot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuantBotDecision" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "act" TEXT NOT NULL,
    "why" TEXT NOT NULL,
    "checks" JSONB NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuantBotDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuantBotTrade" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'opening',
    "plan" JSONB NOT NULL,
    "maxLoss" DECIMAL(14,2),
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "result" DECIMAL(14,2),
    "note" TEXT,

    CONSTRAINT "QuantBotTrade_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QuantBot_userId_kind_key" ON "QuantBot"("userId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "QuantBotDecision_botId_day_key" ON "QuantBotDecision"("botId", "day");

-- CreateIndex
CREATE INDEX "QuantBotTrade_botId_state_idx" ON "QuantBotTrade"("botId", "state");

-- AddForeignKey
ALTER TABLE "QuantBot" ADD CONSTRAINT "QuantBot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuantBotDecision" ADD CONSTRAINT "QuantBotDecision_botId_fkey" FOREIGN KEY ("botId") REFERENCES "QuantBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuantBotTrade" ADD CONSTRAINT "QuantBotTrade_botId_fkey" FOREIGN KEY ("botId") REFERENCES "QuantBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
