-- Data only (no schema change, so no drift). Relabels the AI assistant's
-- telemetry rows written under its earlier system id to `startova-ai`, so every
-- row of that service is stored under one id and no reader needs an alias.
-- Where a relabelled row would collide with an existing one on a unique key,
-- the older duplicate is removed first (it is the same component's stale beat).
UPDATE "AgentRun"      SET "system" = 'startova-ai' WHERE "system" = 'tradew-ai';
UPDATE "AgentActivity" SET "system" = 'startova-ai' WHERE "system" = 'tradew-ai';
UPDATE "AiCallLog"     SET "system" = 'startova-ai' WHERE "system" = 'tradew-ai';

DELETE FROM "ComponentHeartbeat" o
  WHERE (o."componentId" LIKE 'tradew-ai.%' OR o."componentId" = 'process.tradew-ai')
    AND EXISTS (SELECT 1 FROM "ComponentHeartbeat" n
                WHERE n."instanceId" = o."instanceId"
                  AND n."componentId" = replace(o."componentId", 'tradew-ai', 'startova-ai'));
UPDATE "ComponentHeartbeat" SET "componentId" = replace("componentId", 'tradew-ai', 'startova-ai')
  WHERE "componentId" LIKE 'tradew-ai.%' OR "componentId" = 'process.tradew-ai';
UPDATE "ComponentHeartbeat" SET "process" = 'startova-ai' WHERE "process" = 'tradew-ai';

DELETE FROM "ConnectionEdgeMetric" o
  WHERE o."edgeId" LIKE '%tradew-ai%'
    AND EXISTS (SELECT 1 FROM "ConnectionEdgeMetric" n
                WHERE n."edgeId" = replace(o."edgeId", 'tradew-ai', 'startova-ai')
                  AND n."instanceId" = o."instanceId"
                  AND n."observedFrom" = o."observedFrom"
                  AND n."windowStart" = o."windowStart");
UPDATE "ConnectionEdgeMetric"  SET "edgeId" = replace("edgeId", 'tradew-ai', 'startova-ai') WHERE "edgeId" LIKE '%tradew-ai%';
UPDATE "ConnectionStatusEvent" SET "edgeId" = replace("edgeId", 'tradew-ai', 'startova-ai') WHERE "edgeId" LIKE '%tradew-ai%';
