-- Institutional traders: the setup of every agent trade, the watched setups and their test on past candles.
-- Additive only: three new tables, one trigger function, two triggers.

-- CreateTable
CREATE TABLE "SetupRecord" (
    "id" TEXT NOT NULL,
    "tradeKey" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "strategyName" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "timeframe" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL,
    "candleAt" TIMESTAMP(3) NOT NULL,
    "steps" JSONB NOT NULL,
    "plan" JSONB NOT NULL,
    "contract" JSONB,
    "proof" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SetupRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionalSetup" (
    "id" TEXT NOT NULL,
    "setupKey" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "endedReason" TEXT,
    "sweepAt" TIMESTAMP(3) NOT NULL,
    "candleAt" TIMESTAMP(3) NOT NULL,
    "returnedAt" TIMESTAMP(3),
    "stepsDone" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "levels" JSONB NOT NULL,
    "biggerResult" TEXT NOT NULL,
    "proof" JSONB,
    "watchResult" TEXT,
    "watchR" DECIMAL(8,3),
    "watchPlan" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstitutionalSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionalMeasurement" (
    "id" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "symbols" INTEGER NOT NULL DEFAULT 0,
    "read" INTEGER NOT NULL DEFAULT 0,
    "fromDay" TEXT,
    "toDay" TEXT,
    "passed" BOOLEAN,
    "report" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "InstitutionalMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SetupRecord_tradeKey_key" ON "SetupRecord"("tradeKey");

-- CreateIndex
CREATE INDEX "SetupRecord_symbol_decidedAt_idx" ON "SetupRecord"("symbol", "decidedAt");

-- CreateIndex
CREATE UNIQUE INDEX "InstitutionalSetup_setupKey_key" ON "InstitutionalSetup"("setupKey");

-- CreateIndex
CREATE INDEX "InstitutionalSetup_state_candleAt_idx" ON "InstitutionalSetup"("state", "candleAt");

-- CreateIndex
CREATE INDEX "InstitutionalSetup_sweepAt_idx" ON "InstitutionalSetup"("sweepAt");

-- CreateIndex
CREATE INDEX "InstitutionalSetup_symbol_sweepAt_idx" ON "InstitutionalSetup"("symbol", "sweepAt");

-- CreateIndex
CREATE INDEX "InstitutionalMeasurement_ruleVersion_startedAt_idx" ON "InstitutionalMeasurement"("ruleVersion", "startedAt");

-- Append-only: what a trade was decided on is never rewritten. Any UPDATE,
-- DELETE or TRUNCATE fails at the database, whoever issues it.
CREATE OR REPLACE FUNCTION "setup_record_append_only"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'SetupRecord is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SetupRecord_no_update_delete"
    BEFORE UPDATE OR DELETE ON "SetupRecord"
    FOR EACH ROW EXECUTE FUNCTION "setup_record_append_only"();

CREATE TRIGGER "SetupRecord_no_truncate"
    BEFORE TRUNCATE ON "SetupRecord"
    FOR EACH STATEMENT EXECUTE FUNCTION "setup_record_append_only"();
