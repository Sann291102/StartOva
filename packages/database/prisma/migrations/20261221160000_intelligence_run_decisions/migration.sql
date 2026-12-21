-- PR B: the open setups of each Intelligence pass with their check results.
-- Additive and nullable: older passes keep NULL, and the running code ignores the column.
ALTER TABLE "IntelligenceRun" ADD COLUMN "decisions" JSONB;
