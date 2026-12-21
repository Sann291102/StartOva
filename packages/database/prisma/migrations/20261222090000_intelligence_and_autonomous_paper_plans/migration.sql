-- Owner pricing 2026-12-22: StartOva Intelligence is the primary product and
-- Autonomous Paper Trading an add-on on top of it, both sold as prepaid INR
-- passes (services/api/src/billing/billing.catalog.ts). Data only and
-- additive: two plans and their grants. Inserted here, not only in seed.ts,
-- because the seed does not run in production. Re-running changes nothing.
-- The earlier `sentinel_pro` plan and every existing subscription are left as
-- they are.

-- StartOva Intelligence: the same grants Sentinel Pro carried (the `sentinel`
-- capability is what Intelligence access is built on), plus
-- `intelligence_addon`, so a pass buyer keeps access when INTELLIGENCE_ADDON_GATE
-- is switched on. No grace days: a prepaid pass ends when it ends.
INSERT INTO "Plan" ("id", "code", "name", "description", "trialDays", "graceDays", "active", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'intelligence', 'StartOva Intelligence', 'Live market structure, the agents'' reading and the evidence behind it. Prepaid pass.', 0, 0, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", g.capability, g.metric, g.lim, g.period::"QuotaPeriod"
FROM "Plan" p
CROSS JOIN (VALUES
  ('sentinel', 'sentinel_requests', 500, 'DAY'),
  ('intelligence_addon', NULL, NULL, NULL),
  ('paper_trading', NULL, NULL, NULL),
  ('advanced_market_intelligence', NULL, NULL, NULL),
  ('neural_brain', 'ai_requests', 300, 'DAY')
) AS g(capability, metric, lim, period)
WHERE p."code" = 'intelligence'
ON CONFLICT ("planId", "capability") DO NOTHING;

-- Autonomous Paper Trading add-on: only the add-on capability. Entries also
-- need Intelligence access and PAPER_AUTOPILOT=on (zone-execution entry gate).
INSERT INTO "Plan" ("id", "code", "name", "description", "trialDays", "graceDays", "active", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'autonomous_paper', 'Autonomous Paper Trading', 'Add-on to StartOva Intelligence: the agent opens and closes simulated (paper) trades from Intelligence research. Paper only. Prepaid pass.', 0, 0, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "PlanGrant" ("id", "planId", "capability")
SELECT gen_random_uuid()::text, p."id", 'paper_autopilot'
FROM "Plan" p
WHERE p."code" = 'autonomous_paper'
ON CONFLICT ("planId", "capability") DO NOTHING;
