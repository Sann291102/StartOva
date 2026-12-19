-- StartOva rebrand: display names of the two plans that carried the old brand.
-- Data only (no schema change, so no drift). The plan CODES `tradew_pro` and
-- `tradew_ultimate` are identifiers referenced by entitlements and Stripe
-- metadata and are deliberately NOT renamed. Each UPDATE only touches a row
-- that still has the old seeded name, so a name an operator edited is kept.
UPDATE "Plan" SET "name" = 'StartOva Pro' WHERE "code" = 'tradew_pro' AND "name" = 'TradeW Pro';
UPDATE "Plan" SET "name" = 'StartOva Ultimate' WHERE "code" = 'tradew_ultimate' AND "name" = 'TradeW Ultimate';
