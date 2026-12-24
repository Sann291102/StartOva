-- A daily number of backtest runs per person, counted on the Indian business
-- day by services/api/src/backtest/backtest-allowance.ts.
--   Free: 5 runs a day. Paid research plans: 20 runs a day.
-- Data only and additive. Re-running changes nothing, and an operator's later
-- change to a limit is never overwritten (ON CONFLICT DO NOTHING).
INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", 'backtest_runs', 'backtest.runs',
       CASE WHEN p."code" = 'free' THEN 5 ELSE 20 END, 'DAY'::"QuotaPeriod"
FROM "Plan" p
WHERE p."code" IN ('free', 'intelligence', 'sentinel_pro', 'startova_pro', 'startova_ultimate', 'enterprise')
ON CONFLICT ("planId", "capability") DO NOTHING;
