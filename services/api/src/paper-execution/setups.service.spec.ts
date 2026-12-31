import { describe, expect, it, vi } from 'vitest';
import type { LeaderElectionService } from '../common/leader-election';
import type { PrismaService } from '../prisma/prisma.service';
import type { StructureScanService } from '../workstation/structure-scan.service';
import { SetupsService } from './setups.service';

/** Six decisions without a record, and a candle source that answers what the test says. */
function keeper(answer: () => unknown) {
  const ids = Array.from({ length: 6 }, (_, i) => ({ id: `i${i}` }));
  const prisma = {
    executionIntent: { findMany: async () => ids, findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, symbol: 'NIFTY', decidedAt: new Date(), bias: 'bullish' }) },
    autonomousTrade: { findMany: async () => [] },
    setupRecord: { findMany: async () => [], findUnique: async () => null, createMany: vi.fn() },
    executionPosition: { findFirst: async () => ({ intentId: 'i0' }) },
    position: { findFirst: async () => ({ instrumentId: 'x', productType: 'NRML', quantity: 1 }) },
  };
  const fetchCandles = vi.fn(async () => answer());
  const setups = new SetupsService(prisma as unknown as PrismaService, { isLeader: () => true } as unknown as LeaderElectionService, { fetchCandles } as unknown as StructureScanService);
  return { setups, fetchCandles };
}

describe('the setup keeper and a busy price feed', () => {
  it('stops its round at the first “busy”, because the limit is that of the whole account', async () => {
    const { setups, fetchCandles } = keeper(() => 'busy'), now = Date.now();
    await setups.tick(now);
    expect(fetchCandles).toHaveBeenCalledTimes(1);
    await setups.tick(now + 10_000);
    expect(fetchCandles).toHaveBeenCalledTimes(1);
    await setups.tick(now + 120_000);
    expect(fetchCandles).toHaveBeenCalledTimes(2);
  });

  it('goes on with the next trade when only one stock did not answer', async () => {
    const { setups, fetchCandles } = keeper(() => null);
    await setups.tick(Date.now());
    expect(fetchCandles).toHaveBeenCalledTimes(4);
  });

  it('tells an open chart that it is for a moment, and does not ask the feed again meanwhile', async () => {
    const { setups, fetchCandles } = keeper(() => 'busy');
    const first = await setups.ofPosition('u', 'p');
    expect(first).toMatchObject({ status: 'none', reason: 'busy' });
    expect((first as { text: string }).text).toMatch(/busy/);
    await setups.ofPosition('u', 'p');
    expect(fetchCandles).toHaveBeenCalledTimes(1);
  });

  it('a stock without candles of that time stays “not recorded”', async () => {
    expect(await keeper(() => null).setups.ofPosition('u', 'p')).toMatchObject({ status: 'none', reason: 'no_record' });
  });
});
