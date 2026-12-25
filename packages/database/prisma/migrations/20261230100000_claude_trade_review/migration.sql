-- Claude's recorded review of an accepted paper-trading opportunity.
-- Additive only: one new table, read by the admin console and nothing else.
CREATE TABLE "ClaudeTradeReview" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "verdict" TEXT,
    "confidence" INTEGER,
    "summary" TEXT,
    "supporting" JSONB,
    "opposing" JSONB,
    "briefing" JSONB NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "model" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "ClaudeTradeReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClaudeTradeReview_candidateId_key" ON "ClaudeTradeReview"("candidateId");
CREATE INDEX "ClaudeTradeReview_requestedAt_idx" ON "ClaudeTradeReview"("requestedAt");
CREATE INDEX "ClaudeTradeReview_decisionId_idx" ON "ClaudeTradeReview"("decisionId");
