import { defineConfig } from 'vitest/config';

/**
 * Cheap, dependency-free checks for the market-data runtime. The feed itself
 * needs Dhan and Postgres; these pin the decisions that would otherwise fail
 * silently (health wording, scrip-master scope, tick validity).
 */
export default defineConfig({
  test: {
    include: [
      'src/health-status.spec.ts',
      'src/scrip-master/scrip-master.scope.spec.ts',
    ],
    environment: 'node',
    testTimeout: 5_000,
  },
});
