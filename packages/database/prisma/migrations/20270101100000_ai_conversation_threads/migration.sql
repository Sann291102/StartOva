-- Several conversations a day, each with a name and the chart it was about.
-- No row is changed: every thread of before stays one thread.
DROP INDEX "AiConversation_userId_tradingDay_key";

ALTER TABLE "AiConversation"
  ADD COLUMN "title" TEXT,
  ADD COLUMN "symbol" TEXT,
  ADD COLUMN "timeframe" TEXT,
  ADD COLUMN "deletedAt" TIMESTAMP(3);

CREATE INDEX "AiConversation_userId_deletedAt_lastMessageAt_idx" ON "AiConversation"("userId", "deletedAt", "lastMessageAt");
