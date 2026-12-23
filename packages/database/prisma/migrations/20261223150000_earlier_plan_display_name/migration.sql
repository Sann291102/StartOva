-- The name customers read on their profile and in emails for the plan that
-- StartOva Intelligence replaced. Only the label: the code, the price, the
-- subscriptions and the access it grants stay as they are.
UPDATE "Plan" SET "name" = 'StartOva Intelligence (earlier plan)' WHERE "code" = 'sentinel_pro' AND "name" = 'Sentinel Pro';
