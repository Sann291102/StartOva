/**
 * Rules the database keeps by itself, and that Prisma cannot see.
 *
 * They exist only in the migrations. `prisma db push`, or a database rebuilt
 * from schema.prisma, would lose them without a word: evidence records could be
 * edited, and two Dhan accounts could both be the default. CI runs this after
 * applying every migration; run it by hand after restoring a backup.
 *
 *   DATABASE_URL=… node scripts/check-db-objects.mjs
 */
import { createRequire } from 'node:module';

const { PrismaClient } = createRequire(import.meta.url)('@prisma/client');

const EXPECTED = [
  ['trigger', 'DecisionRecord_no_update_delete', 'evidence records cannot be changed or deleted'],
  ['trigger', 'DecisionRecord_no_truncate', 'evidence records cannot be emptied'],
  ['trigger', 'SetupRecord_no_update_delete', 'the setup of an agent trade cannot be changed or deleted'],
  ['trigger', 'SetupRecord_no_truncate', 'the setups of agent trades cannot be emptied'],
  ['index', 'BrokerCredential_provider_feedDefault_key', 'one default Dhan account'],
  ['index', 'UniverseInstrument_searchText_idx', 'fast instrument search'],
  ['extension', 'pg_trgm', 'instrument search'],
  ['extension', 'vector', 'knowledge search'],
];

const prisma = new PrismaClient();
try {
  const rows = await prisma.$queryRaw`
    SELECT 'trigger' AS kind, tgname::text AS name FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D'
    UNION ALL SELECT 'index', indexname::text FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL SELECT 'extension', extname::text FROM pg_extension`;
  const present = new Set(rows.map((r) => `${r.kind} ${r.name}`));
  const missing = EXPECTED.filter(([kind, name]) => !present.has(`${kind} ${name}`));
  for (const [kind, name, why] of missing) console.error(`missing ${kind} ${name}: ${why}`);
  if (missing.length) process.exitCode = 1;
  else console.log(`${EXPECTED.length} database objects outside schema.prisma are in place`);
} finally {
  await prisma.$disconnect();
}
