-- StartOva rename, data only (no schema change, so no drift).
--
-- 1. Plan codes. Plans are referenced everywhere by "planId", never by code, so
--    renaming the code column is safe. Guarded so it is a no-op when a
--    StartOva-coded plan already exists.
UPDATE "Plan" SET "code" = 'startova_pro'
  WHERE "code" = 'tradew_pro'
    AND NOT EXISTS (SELECT 1 FROM "Plan" WHERE "code" = 'startova_pro');
UPDATE "Plan" SET "code" = 'startova_ultimate'
  WHERE "code" = 'tradew_ultimate'
    AND NOT EXISTS (SELECT 1 FROM "Plan" WHERE "code" = 'startova_ultimate');

-- 2. Synthetic, never-mailed account addresses (phone-only sign-ups, autonomous
--    agent accounts, paper execution profiles, local seed/test users). These
--    domains are not real and nobody signs in with them; the code now writes
--    and recognises only the StartOva forms. Each row is skipped if its new
--    address is already taken, so the unique index can never be violated.
UPDATE "User" u SET "email" = regexp_replace(u."email", '@phone\.tradew\.local$', '@phone.startova.local')
  WHERE u."email" LIKE '%@phone.tradew.local'
    AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = regexp_replace(u."email", '@phone\.tradew\.local$', '@phone.startova.local'));
UPDATE "User" u SET "email" = regexp_replace(u."email", '@agents\.tradew\.local$', '@agents.startova.local')
  WHERE u."email" LIKE '%@agents.tradew.local'
    AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = regexp_replace(u."email", '@agents\.tradew\.local$', '@agents.startova.local'));
UPDATE "User" u SET "email" = regexp_replace(u."email", '@paper\.sentinel\.tradew\.internal$', '@paper.sentinel.startova.internal')
  WHERE u."email" LIKE '%@paper.sentinel.tradew.internal'
    AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = regexp_replace(u."email", '@paper\.sentinel\.tradew\.internal$', '@paper.sentinel.startova.internal'));
UPDATE "User" u SET "email" = regexp_replace(u."email", '@tradew\.local$', '@startova.local')
  WHERE u."email" LIKE '%@tradew.local'
    AND NOT EXISTS (SELECT 1 FROM "User" x WHERE x."email" = regexp_replace(u."email", '@tradew\.local$', '@startova.local'));
