-- Additive. A console session can be ended before its 12 hours, and all of an operator's when the password changes.
ALTER TABLE "OperatorAccount" ADD COLUMN "sessionsFrom" TIMESTAMP(3);

CREATE TABLE "EndedOperatorSession" (
    "id" TEXT NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EndedOperatorSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EndedOperatorSession_endedAt_idx" ON "EndedOperatorSession"("endedAt");
