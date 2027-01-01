import { createProviderManager, loadProvidersConfigFromEnv } from '@startova/ai-core';

/**
 * Dependency probes shared by `/ready` and admin `/health`.
 *
 * `/ready` still 503s only when the database is unreachable: markets and paper
 * orders must keep serving when an LLM or the planner is down. The extra
 * checks are reported, not used as a load-balancer kill signal.
 *
 * Public payloads name no host, URL or provider — only whether the dependency
 * answered.
 */

const PROBE_TIMEOUT_MS = 2_000;

export function llmAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    createProviderManager(loadProvidersConfigFromEnv(env)).getLlm();
    return true;
  } catch {
    return false;
  }
}

export async function probeHttp(
  url: string | null,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<{ ok: boolean; latencyMs: number; brain?: string; error?: string }> {
  if (!url) return { ok: false, latencyMs: 0, error: 'unconfigured' };
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const latencyMs = Date.now() - started;
    let brain: string | undefined;
    try {
      const body = (await res.json()) as { brain?: unknown };
      if (typeof body?.brain === 'string') brain = body.brain;
    } catch {
      // Health bodies that are not JSON still count as a live process.
    }
    return { ok: res.ok, latencyMs, ...(brain ? { brain } : {}), ...(res.ok ? {} : { error: 'unavailable' }) };
  } catch {
    return { ok: false, latencyMs: Date.now() - started, error: 'unavailable' };
  }
}

export function startovaAiHealthUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.STARTOVA_AI_SERVICE_URL?.trim();
  if (configured) return `${configured.replace(/\/$/, '')}/health`;
  if (env.NODE_ENV === 'production') return null;
  const port = env.STARTOVA_AI_PORT?.trim() || '4020';
  return `http://127.0.0.1:${port}/health`;
}

export function siblingHealthUrl(
  envName: string,
  fallbackPort: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const configured = env[envName]?.trim();
  if (configured) return `${configured.replace(/\/$/, '')}/health`;
  if (env.NODE_ENV === 'production') return null;
  return `http://127.0.0.1:${fallbackPort}/health`;
}
