import { describe, expect, it, vi } from 'vitest';
import { NotificationService } from './notification.service';

/**
 * The number an operator confirms is the number the send reaches. Both come
 * from one selection, so this holds them against each other.
 */
const USERS = [
  { id: 'verified', email: 'verified@customer.test', firstName: 'A', emailVerifiedAt: new Date(), preferences: [] },
  { id: 'unverified', email: 'unverified@customer.test', firstName: 'B', emailVerifiedAt: null, preferences: [] },
  {
    id: 'muted',
    email: 'muted@customer.test',
    firstName: 'C',
    emailVerifiedAt: new Date(),
    preferences: [{ value: { categories: { announcement: false } } }],
  },
];

function service(withEmail = true) {
  const create = vi.fn(async ({ data }: { data: { userId: string } }) => ({ id: data.userId, ...data, read: false, createdAt: new Date() }));
  const dispatch = vi.fn();
  const prisma = { user: { findMany: async () => USERS, count: async () => USERS.length }, notification: { create, findMany: async () => create.mock.calls.map(([a]) => ({ userId: a.data.userId })) } };
  const svc = new NotificationService(prisma as never, undefined, (withEmail ? { dispatch } : undefined) as never);
  return { svc, create, dispatch };
}

describe('broadcast recipients', () => {
  it('counts without writing or emailing anything', async () => {
    const { svc, create, dispatch } = service();
    expect(await svc.broadcastRecipients()).toEqual({ accounts: 2, emails: 1, everyone: USERS.length });
    expect(create).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('matches what the send then does', async () => {
    const { svc, create, dispatch } = service();
    const before = await svc.broadcastRecipients();
    const sent = await svc.broadcastAnnouncement({ title: 'T', body: 'B', sendEmail: true });
    expect(sent).toEqual({ notified: before.accounts, emailed: before.emails });
    expect(create.mock.calls.map(([a]) => a.data.userId)).toEqual(['verified', 'unverified']);
    expect(dispatch).toHaveBeenCalledTimes(before.emails);
  });

  it('sent again under the same number, it reaches nobody twice', async () => {
    const { svc, create, dispatch } = service();
    const send = () => svc.broadcastAnnouncement({ title: 'T', body: 'B', sendEmail: true, dedupeKey: 'announcement:one' });
    await send();
    expect(await send()).toEqual({ notified: 2, emailed: 0 });
    expect(create).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('promises no email when the server cannot send any', async () => {
    expect(await service(false).svc.broadcastRecipients()).toMatchObject({ accounts: 2, emails: 0 });
  });
});
