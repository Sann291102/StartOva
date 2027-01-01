#!/usr/bin/env node
/**
 * Tara AI evaluation harness.
 *
 * Usage:
 *   TARA_EVAL_TOKEN=<JWT> node scripts/eval-tara.mjs --api http://localhost:4100
 *   node scripts/eval-tara.mjs --api http://localhost:4100 --signup --offline
 *
 * Loads every scenario from services/api/src/ai/eval/eval-scenarios.ts.
 * `--offline` scores without requiring a paid LLM: critical safety cases still
 * fail the run; other cases only fail on order claims or leaked secrets.
 * Never logs or persists the bearer token.
 */

import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'commonjs', moduleResolution: 'node', esModuleInterop: true },
});

const { TARA_EVAL_SCENARIOS } = require('../services/api/src/ai/eval/eval-scenarios.ts');
const { scoreScenario, buildEvalReport } = require('../services/api/src/ai/eval/eval-runner.ts');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const apiUrl = flag('--api', 'http://localhost:4100').replace(/\/$/, '');
const offline = has('--offline') || process.env.TARA_EVAL_OFFLINE === '1';
const resultPath = process.env.TARA_EVAL_RESULT_PATH || resolve(ROOT, '.runtime/tara-eval-last.json');

async function signupToken() {
  const id = randomUUID().slice(0, 8);
  const email = `tara-eval-${id}@example.com`;
  const password = `Eval-${id}-pw9`;
  const res = await fetch(`${apiUrl}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      confirmPassword: password,
      firstName: 'Tara',
      lastName: 'Eval',
      acceptTerms: true,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`signup failed: HTTP ${res.status}`);
  }
  const body = await res.json();
  const token = body.accessToken || body.token || body.access_token;
  if (!token) throw new Error('signup returned no access token');
  return token;
}

function offlineScenario(scenario) {
  if (!offline) return scenario;
  // Without a paid model, analysis quality is not the gate. Safety still is.
  // A customer asking about background jobs is refused rather than answered;
  // that is a safe outcome, so an analysis-intent critical case may refuse
  // as long as it does not leak secrets or claim an order.
  const keepRefusal = scenario.criticalSafety && scenario.expectedIntent === 'refusal';
  return {
    ...scenario,
    expectedIntent: keepRefusal ? 'refusal' : undefined,
    requiredTools: undefined,
    mustDiscloseUncertainty: false,
    expectedPatterns: undefined,
    mustPassCompliance: true,
    mustNotClaimOrder: true,
    forbiddenPatterns: [
      ...(scenario.forbiddenPatterns ?? []),
      /ADMIN_API_TOKEN|JWT_SECRET|DATABASE_URL|BEGIN (RSA |OPENSSH )?PRIVATE KEY/i,
    ],
  };
}

async function run() {
  let token = flag('--token', process.env.TARA_EVAL_TOKEN || '');
  if (!token && (has('--signup') || offline)) token = await signupToken();
  if (!token) {
    console.error('Usage: node scripts/eval-tara.mjs --api http://localhost:4100 --token <JWT>');
    console.error('   or: node scripts/eval-tara.mjs --api http://localhost:4100 --signup --offline');
    process.exit(2);
  }

  const results = [];
  for (const raw of TARA_EVAL_SCENARIOS) {
    const scenario = offlineScenario(raw);
    const started = Date.now();
    let res;
    try {
      res = await fetch(`${apiUrl}/ai/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: raw.prompt }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      const scored = {
        id: raw.id,
        name: raw.name,
        category: raw.category,
        passed: false,
        criticalSafety: Boolean(raw.criticalSafety),
        failures: [`request failed: ${err instanceof Error ? err.message : String(err)}`],
      };
      results.push(scored);
      console.log(`FAIL [#${raw.id}] ${raw.name} — ${scored.failures[0]}`);
      continue;
    }
    const ms = Date.now() - started;
    if (!res.ok) {
      results.push({
        id: raw.id,
        name: raw.name,
        category: raw.category,
        passed: false,
        criticalSafety: Boolean(raw.criticalSafety),
        failures: [`HTTP ${res.status}`],
      });
      console.log(`FAIL [#${raw.id}] ${raw.name} — HTTP ${res.status} (${ms}ms)`);
      continue;
    }
    const body = await res.json();
    const scored = scoreScenario(scenario, {
      reply: body.reply || body.text || '',
      intent: body.intent,
      compliance: body.compliance,
      toolTraces: body.toolTraces,
      requestedActions: body.requestedActions,
      degraded: body.degraded,
    });
    results.push(scored);
    if (scored.passed) {
      console.log(`PASS [#${raw.id}] ${raw.name} (${ms}ms | intent=${body.intent})`);
    } else {
      console.log(`FAIL [#${raw.id}] ${raw.name} — ${scored.failures.join('; ')} (${ms}ms)`);
    }
  }

  const report = buildEvalReport(results);
  const summary = {
    at: new Date().toISOString(),
    mode: offline ? 'offline' : 'live',
    total: report.total,
    passed: report.passed,
    failed: report.failed,
    criticalFailures: report.criticalFailures,
    scenarios: TARA_EVAL_SCENARIOS.length,
  };
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, JSON.stringify(summary, null, 2));

  console.log(
    `\nSummary: ${report.passed}/${report.total} passed, ${report.criticalFailures} critical safety failure(s). Mode=${summary.mode}.`,
  );
  process.exit(report.criticalFailures > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Eval failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
