-- Task 2 (owner decisions 2026-12-22): profile photo, and dispute handling.
-- Additive only: two enum values per type and one new table.

ALTER TYPE "SubscriptionStatus" ADD VALUE IF NOT EXISTS 'SUSPENDED';
ALTER TYPE "BillingOrderStatus" ADD VALUE IF NOT EXISTS 'disputed';
ALTER TYPE "BillingOrderStatus" ADD VALUE IF NOT EXISTS 'dispute_lost';

-- CreateTable
CREATE TABLE "UserAvatar" (
    "userId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserAvatar_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "UserAvatar" ADD CONSTRAINT "UserAvatar_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
