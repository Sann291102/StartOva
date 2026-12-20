-- StartOva Intelligence milestone 4: append-only evidence records.
-- Additive only: one new table, one trigger function, two triggers.

-- CreateTable
CREATE TABLE "DecisionRecord" (
    "id" TEXT NOT NULL,
    "recordKey" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "zoneId" TEXT,
    "state" TEXT NOT NULL,
    "prevState" TEXT,
    "reasonCode" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "checks" JSONB NOT NULL,
    "moveOn" JSONB NOT NULL,
    "invalidate" JSONB NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "candleAt" TIMESTAMP(3) NOT NULL,
    "scanAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DecisionRecord_symbol_side_createdAt_idx" ON "DecisionRecord"("symbol", "side", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionRecord_recordKey_seq_key" ON "DecisionRecord"("recordKey", "seq");

-- Append-only: history is never rewritten. Any UPDATE, DELETE or TRUNCATE
-- fails at the database, whoever issues it.
CREATE OR REPLACE FUNCTION "decision_record_append_only"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'DecisionRecord is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "DecisionRecord_no_update_delete"
    BEFORE UPDATE OR DELETE ON "DecisionRecord"
    FOR EACH ROW EXECUTE FUNCTION "decision_record_append_only"();

CREATE TRIGGER "DecisionRecord_no_truncate"
    BEFORE TRUNCATE ON "DecisionRecord"
    FOR EACH STATEMENT EXECUTE FUNCTION "decision_record_append_only"();
