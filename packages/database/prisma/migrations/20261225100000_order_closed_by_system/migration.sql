-- Who closed it: StartOva at the end of the day or at expiry. Adds only.
ALTER TABLE "Order" ADD COLUMN "closedBySystem" TEXT;
