import { defineConfig } from 'vitest/config';

/**
 * ai-core's first test runner.
 *
 * `include` is an allowlist, matching the convention `services/api` and
 * `services/sentinel` set: adding a suite is a deliberate act, and this config
 * can never start failing on code it was never scoped to cover.
 *
 * Everything listed is pure — the cognition network takes all of its
 * infrastructure through injected ports, so the whole four-layer loop runs with
 * three small fakes and no database, no network and no clock it was not handed.
 */
export default defineConfig({
  test: {
    include: [
      // The four-layer network: gating, corroboration, and the learning rule.
      // The rule is the part worth pinning — a weight update that silently does
      // nothing produces a console that looks alive and never learns.
      'src/cognition/cognition.spec.ts',
      // What a request to Claude may hold: one field too many and every answer is refused.
      'src/providers/impl/anthropic.spec.ts',
      // Token streams from Anthropic, the OpenAI-compatible chat form, and Grok.
      'src/providers/impl/stream.spec.ts',
      // The same for OpenAI and Grok, how their answers are read, and why a model did not answer.
      'src/providers/impl/openai-responses.spec.ts', 'src/providers/model-call-error.spec.ts', 'src/providers/choice.spec.ts',
      // The cross-process telemetry forwarder: bounded, drop-oldest, never a
      // default destination, never throws into the caller.
      'src/telemetry/forwarder.spec.ts', 'src/telemetry/edges.spec.ts',
      // Provider failover, retry policy, blank-key guard and per-tier env overrides.
      'src/providers/provider-manager.spec.ts',
      // Default versioned Tara & planner prompt library.
      'src/prompts/tara-prompts.spec.ts',
    ],
    environment: 'node',
    testTimeout: 5_000,
  },
});
