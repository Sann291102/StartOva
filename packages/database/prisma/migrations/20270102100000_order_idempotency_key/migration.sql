-- An order that is sent again after a lost answer is recognised by the key of the first one.
-- No row is changed: orders of before have no key, and any number of rows may have none.
ALTER TABLE "Order" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order"("userId", "idempotencyKey");
