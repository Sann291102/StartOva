-- Owner decisions D4 to D7 (2026-12-22): one daily AI allowance per user,
-- counted on the Indian business day by services/api/src/ai-usage.
--   Free:                  5 requests and 40,000 tokens a day
--   StartOva Intelligence: 50 requests and 250,000 tokens a day, and AI
--                          research (`ai_research`) is included
-- Data only and additive: the `free` plan if it is missing (the seed does not
-- run in production) and grants. Re-running changes nothing, and an operator's
-- later change to a limit is never overwritten (ON CONFLICT DO NOTHING).
-- Limits live in PlanGrant so they can be changed without a deploy:
--   capability `ai_assistant`, metric `ai.requests`  (requests per day)
--   capability `ai_tokens`,    metric `ai.tokens`    (tokens per day)

INSERT INTO "Plan" ("id", "code", "name", "description", "trialDays", "graceDays", "active", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'free', 'Free', 'Paper trading with a realistic virtual account.', 0, 0, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", g.capability, g.metric, g.lim, 'DAY'::"QuotaPeriod"
FROM "Plan" p
CROSS JOIN (VALUES
  ('ai_assistant', 'ai.requests', 5),
  ('ai_tokens', 'ai.tokens', 40000)
) AS g(capability, metric, lim)
WHERE p."code" = 'free'
ON CONFLICT ("planId", "capability") DO NOTHING;

-- Intelligence, and the plans that already include everything Intelligence
-- does (`sentinel_pro` is its predecessor; `startova_ultimate` and
-- `enterprise` are supersets; `startova_pro` already sells AI research), get
-- the Intelligence allowance so no existing paid customer drops to Free.
INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", g.capability, g.metric, g.lim, 'DAY'::"QuotaPeriod"
FROM "Plan" p
CROSS JOIN (VALUES
  ('ai_assistant', 'ai.requests', 50),
  ('ai_tokens', 'ai.tokens', 250000)
) AS g(capability, metric, lim)
WHERE p."code" IN ('intelligence', 'sentinel_pro', 'startova_pro', 'startova_ultimate', 'enterprise')
ON CONFLICT ("planId", "capability") DO NOTHING;

-- AI research is part of Intelligence (and of its predecessor). No quota on
-- the grant itself: the shared daily allowance above meters it.
INSERT INTO "PlanGrant" ("id", "planId", "capability")
SELECT gen_random_uuid()::text, p."id", 'ai_research'
FROM "Plan" p
WHERE p."code" IN ('intelligence', 'sentinel_pro')
ON CONFLICT ("planId", "capability") DO NOTHING;
