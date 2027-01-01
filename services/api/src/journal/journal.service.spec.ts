import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JournalService } from './journal.service';

describe('JournalService', () => {
  const prisma = {
    journalEntry: {
      findMany: vi.fn(),
      create: vi.fn(async ({ data }: { data: unknown }) => data),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
  const svc = new JournalService(prisma as never);

  it('refuses an empty note and an unknown mood', async () => {
    await expect(svc.add('u1', { content: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.add('u1', { content: 'Held the plan.', mood: 'euphoric' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stores a trimmed note with a known mood', async () => {
    await svc.add('u1', { content: '  Waited for the close.  ', mood: 'Focused', tags: [' nifty ', ''] });
    expect(prisma.journalEntry.create).toHaveBeenCalledWith({
      data: { userId: 'u1', content: 'Waited for the close.', mood: 'focused', tags: ['nifty'] },
    });
  });
});
