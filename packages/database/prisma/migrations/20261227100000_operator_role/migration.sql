-- Everybody who can open the console today keeps every right (owner decision 2026-12-24).
ALTER TABLE "OperatorAccount" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'owner';
