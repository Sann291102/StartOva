-- Trading rules a person sets once; every trading day opens its session from them.
CREATE TABLE "DisciplineRules" (
    "userId" TEXT NOT NULL,
    "maxMinutes" INTEGER NOT NULL,
    "maxTrades" INTEGER NOT NULL,
    "maxLoss" DECIMAL(12,2) NOT NULL,
    "targetProfit" DECIMAL(12,2),
    "nextFrom" TEXT,
    "nextMaxMinutes" INTEGER,
    "nextMaxTrades" INTEGER,
    "nextMaxLoss" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DisciplineRules_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "DisciplineRules" ADD CONSTRAINT "DisciplineRules_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
