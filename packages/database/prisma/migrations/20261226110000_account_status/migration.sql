-- An account can be suspended, and access tokens given out before a change can be ended.
-- Additive: older code ignores the three columns.
ALTER TABLE "User" ADD COLUMN "suspendedAt" TIMESTAMP(3),
ADD COLUMN "suspendedReason" TEXT,
ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
