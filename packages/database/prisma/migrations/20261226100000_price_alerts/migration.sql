-- Price alerts a person sets. A new table; nothing that exists changes.
CREATE TABLE "PriceAlert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "round" INTEGER NOT NULL DEFAULT 1,
    "byEmail" BOOLEAN NOT NULL DEFAULT false,
    "sentAt" TIMESTAMP(3),
    "sentValue" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PriceAlert_userId_createdAt_idx" ON "PriceAlert"("userId", "createdAt");
CREATE INDEX "PriceAlert_state_id_idx" ON "PriceAlert"("state", "id");
ALTER TABLE "PriceAlert" ADD CONSTRAINT "PriceAlert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- How many alerts a plan has at a time. An operator's later change is never overwritten.
INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaLimit")
SELECT gen_random_uuid()::text, p."id", 'price_alerts', CASE WHEN p."code" = 'free' THEN 5 ELSE 20 END
FROM "Plan" p
WHERE p."code" IN ('free', 'intelligence', 'sentinel_pro', 'startova_pro', 'startova_ultimate', 'enterprise')
ON CONFLICT ("planId", "capability") DO NOTHING;
