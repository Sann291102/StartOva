import { defineConfig } from 'vitest/config';

/**
 * Pure checks for the conversation brain: the plan validator, the service
 * token gate, and the health contract when agent definitions are missing.
 * No Nest process, no network, no paid provider.
 */
export default defineConfig({
  test: {
    include: [
      'src/assistant/plan-schema.spec.ts',
      'src/assistant/assistant.service.spec.ts',
      'src/assistant/assistant.controller.spec.ts',
      'src/service-token.guard.spec.ts',
    ],
    environment: 'node',
    testTimeout: 5_000,
  },
});
