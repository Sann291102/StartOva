-- StartOva Intelligence as three plans of 28 days: Basic, Gold, Premium.
-- Data only and additive, inserted here because the seed does not run in
-- production. Re-running changes nothing, and an operator's later change to a
-- limit is never overwritten. Nothing is put on sale by this: that is the
-- server setting INTELLIGENCE_PLANS_ON_SALE.

INSERT INTO "Plan" ("id", "code", "name", "description", "trialDays", "graceDays", "active", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'intelligence_' || lower(w.word), 'StartOva Intelligence ' || w.word,
       'StartOva Intelligence, ' || w.word || ' plan. Paid once for 28 days.', 0, 0, true, NOW(), NOW()
FROM (VALUES ('Basic'), ('Gold'), ('Premium')) AS w(word)
ON CONFLICT ("code") DO NOTHING;

-- The same for all three, as the `intelligence` plan has it.
INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", g.capability, g.metric, g.lim, g.period::"QuotaPeriod"
FROM "Plan" p
CROSS JOIN (VALUES
  ('sentinel', 'sentinel_requests', 500, 'DAY'),
  ('intelligence_addon', NULL, NULL, NULL),
  ('paper_trading', NULL, NULL, NULL),
  ('advanced_market_intelligence', NULL, NULL, NULL),
  ('neural_brain', 'ai_requests', 300, 'DAY'),
  ('ai_research', NULL, NULL, NULL)
) AS g(capability, metric, lim, period)
WHERE p."code" IN ('intelligence_basic', 'intelligence_gold', 'intelligence_premium')
ON CONFLICT ("planId", "capability") DO NOTHING;

-- The daily limits that differ.
INSERT INTO "PlanGrant" ("id", "planId", "capability", "quotaMetric", "quotaLimit", "quotaPeriod")
SELECT gen_random_uuid()::text, p."id", g.capability, g.metric, g.lim, g.period::"QuotaPeriod"
FROM "Plan" p
JOIN (VALUES
  ('intelligence_basic', 'ai_assistant', 'ai.requests', 15, 'DAY'),
  ('intelligence_gold', 'ai_assistant', 'ai.requests', 30, 'DAY'),
  ('intelligence_premium', 'ai_assistant', 'ai.requests', 50, 'DAY'),
  ('intelligence_basic', 'ai_tokens', 'ai.tokens', 75000, 'DAY'),
  ('intelligence_gold', 'ai_tokens', 'ai.tokens', 150000, 'DAY'),
  ('intelligence_premium', 'ai_tokens', 'ai.tokens', 250000, 'DAY'),
  ('intelligence_basic', 'backtest_runs', 'backtest.runs', 10, 'DAY'),
  ('intelligence_gold', 'backtest_runs', 'backtest.runs', 20, 'DAY'),
  ('intelligence_premium', 'backtest_runs', 'backtest.runs', 50, 'DAY'),
  ('intelligence_basic', 'price_alerts', NULL, 10, NULL),
  ('intelligence_gold', 'price_alerts', NULL, 20, NULL),
  ('intelligence_premium', 'price_alerts', NULL, 50, NULL)
) AS g(code, capability, metric, lim, period) ON g.code = p."code"
ON CONFLICT ("planId", "capability") DO NOTHING;

-- The agents: Gold and Premium, and every plan whose holders see them today.
INSERT INTO "PlanGrant" ("id", "planId", "capability")
SELECT gen_random_uuid()::text, p."id", 'intelligence_agents'
FROM "Plan" p
WHERE p."code" IN ('intelligence_gold', 'intelligence_premium', 'intelligence', 'sentinel_pro', 'startova_ultimate', 'enterprise')
ON CONFLICT ("planId", "capability") DO NOTHING;
