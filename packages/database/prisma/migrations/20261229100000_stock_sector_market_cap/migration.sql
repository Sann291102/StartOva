-- Sector map: the market value that weighs a stock inside its sector.
-- Additive only: one nullable column, filled by the weekly sector refresh.
ALTER TABLE "StockSector" ADD COLUMN "marketCapCr" DOUBLE PRECISION;
