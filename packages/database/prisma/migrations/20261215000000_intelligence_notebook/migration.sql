-- Phase 6 & 8: Centralized Intelligence Notebook & Market Session Lifecycle.
-- Additive only: three new tables with no foreign keys onto existing pruned tables.

CREATE TABLE "IntelligenceNotebookEntry" (
    "id" TEXT NOT NULL,
    "subjectKey" TEXT NOT NULL,
    "sessionDate" TEXT NOT NULL,
    "marketSession" TEXT NOT NULL DEFAULT 'OPEN',
    "venue" TEXT,
    "symbol" TEXT,
    "cycleId" TEXT,
    "agentId" TEXT NOT NULL,
    "entryKind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "spotPrice" DOUBLE PRECISION,
    "regime" TEXT,
    "dataFreshnessMs" INTEGER,
    "inputRefs" JSONB,
    "findings" JSONB NOT NULL,
    "conflicts" JSONB,
    "recommendation" TEXT,
    "confidence" DOUBLE PRECISION,
    "reasoning" TEXT NOT NULL,
    "supportingEvidence" JSONB,
    "outputsSent" JSONB,
    "status" TEXT NOT NULL DEFAULT 'recorded',
    "linkedDecisionId" TEXT,
    "linkedTradeId" TEXT,
    "linkedIntentId" TEXT,
    "outcomeStatus" TEXT,
    "realizedR" DOUBLE PRECISION,
    "realizedPnl" DOUBLE PRECISION,
    "mfeR" DOUBLE PRECISION,
    "maeR" DOUBLE PRECISION,
    "postHocSummary" TEXT,
    "learnedLesson" TEXT,
    "evaluatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntelligenceNotebookEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyIntelligenceBrief" (
    "id" TEXT NOT NULL,
    "sessionDate" TEXT NOT NULL,
    "phaseReached" TEXT NOT NULL DEFAULT 'PRE_MARKET',
    "marketNarrative" TEXT NOT NULL,
    "marketSnapshot" JSONB NOT NULL,
    "agentHighlights" JSONB NOT NULL,
    "opportunitiesIdentified" INTEGER NOT NULL DEFAULT 0,
    "opportunitiesTaken" INTEGER NOT NULL DEFAULT 0,
    "opportunitiesRejected" INTEGER NOT NULL DEFAULT 0,
    "waitCount" INTEGER NOT NULL DEFAULT 0,
    "majorConflicts" JSONB NOT NULL,
    "ceoConclusions" JSONB NOT NULL,
    "postTradeOutcomes" JSONB,
    "learningSummary" JSONB,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyIntelligenceBrief_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MarketSessionRun" (
    "id" TEXT NOT NULL,
    "sessionDate" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "phase" TEXT NOT NULL DEFAULT 'OFF_HOURS',
    "preMarketAt" TIMESTAMP(3),
    "marketOpenAt" TIMESTAMP(3),
    "squareOffAt" TIMESTAMP(3),
    "postCloseAt" TIMESTAMP(3),
    "learningDoneAt" TIMESTAMP(3),
    "readinessReport" JSONB,
    "diagnostics" JSONB,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketSessionRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IntelligenceNotebookEntry_subjectKey_key" ON "IntelligenceNotebookEntry"("subjectKey");
CREATE INDEX "IntelligenceNotebookEntry_sessionDate_createdAt_idx" ON "IntelligenceNotebookEntry"("sessionDate", "createdAt");
CREATE INDEX "IntelligenceNotebookEntry_symbol_sessionDate_idx" ON "IntelligenceNotebookEntry"("symbol", "sessionDate");
CREATE INDEX "IntelligenceNotebookEntry_agentId_sessionDate_idx" ON "IntelligenceNotebookEntry"("agentId", "sessionDate");
CREATE INDEX "IntelligenceNotebookEntry_entryKind_sessionDate_idx" ON "IntelligenceNotebookEntry"("entryKind", "sessionDate");
CREATE INDEX "IntelligenceNotebookEntry_linkedDecisionId_idx" ON "IntelligenceNotebookEntry"("linkedDecisionId");
CREATE INDEX "IntelligenceNotebookEntry_outcomeStatus_idx" ON "IntelligenceNotebookEntry"("outcomeStatus");

CREATE UNIQUE INDEX "DailyIntelligenceBrief_sessionDate_key" ON "DailyIntelligenceBrief"("sessionDate");
CREATE INDEX "DailyIntelligenceBrief_sessionDate_idx" ON "DailyIntelligenceBrief"("sessionDate");

CREATE UNIQUE INDEX "MarketSessionRun_sessionDate_venue_key" ON "MarketSessionRun"("sessionDate", "venue");
CREATE INDEX "MarketSessionRun_sessionDate_idx" ON "MarketSessionRun"("sessionDate");
