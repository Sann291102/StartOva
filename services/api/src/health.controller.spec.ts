import { describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller';

describe('HealthController /ready', () => {
  it('reports llm and startova-ai without failing readiness when they are down', async () => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const controller = new HealthController(prisma as never);
    let status = 200;
    const body = await controller.ready({ status: (code: number) => { status = code; } });
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.checks.database.ok).toBe(true);
    expect(body.checks).toHaveProperty('llm');
    expect(body.checks).toHaveProperty('startovaAi');
  });

  it('still 503s when the database is unreachable', async () => {
    const prisma = { $queryRaw: vi.fn().mockRejectedValue(new Error('down')) };
    const controller = new HealthController(prisma as never);
    let status = 200;
    const body = await controller.ready({ status: (code: number) => { status = code; } });
    expect(status).toBe(503);
    expect(body.ok).toBe(false);
  });
});
