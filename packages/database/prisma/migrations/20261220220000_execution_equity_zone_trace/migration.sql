-- M4-B: zone trades in NSE cash (EQUITY) on the existing paper execution tables.
-- Additive and backwards-compatible with the code already running: three
-- option-only columns stop being required (existing rows keep their values),
-- and three nullable/defaulted columns are added.

ALTER TABLE "ExecutionIntent" ALTER COLUMN "optionType" DROP NOT NULL;
ALTER TABLE "ExecutionIntent" ALTER COLUMN "strike" DROP NOT NULL;
ALTER TABLE "ExecutionIntent" ALTER COLUMN "expiry" DROP NOT NULL;
ALTER TABLE "ExecutionIntent" ADD COLUMN "instrumentKind" TEXT NOT NULL DEFAULT 'OPTION';
ALTER TABLE "ExecutionIntent" ADD COLUMN "decisionRecordId" TEXT;
ALTER TABLE "ExecutionIntent" ADD COLUMN "decisionRecordSeq" INTEGER;
CREATE INDEX "ExecutionIntent_decisionRecordId_idx" ON "ExecutionIntent"("decisionRecordId");

ALTER TABLE "ExecutionPosition" ALTER COLUMN "optionType" DROP NOT NULL;

ALTER TABLE "ExecutionJournal" ALTER COLUMN "expiry" DROP NOT NULL;
ALTER TABLE "ExecutionJournal" ALTER COLUMN "strike" DROP NOT NULL;
ALTER TABLE "ExecutionJournal" ALTER COLUMN "optionType" DROP NOT NULL;

-- The zone agent has no confidence model. Null means "not stated", which the
-- learning cycle leaves out of its confidence study; a placeholder 0 would
-- have been read as a 0% decision.
ALTER TABLE "ExecutionIntent" ALTER COLUMN "confidence" DROP NOT NULL;
ALTER TABLE "ExecutionJournal" ALTER COLUMN "confidence" DROP NOT NULL;
