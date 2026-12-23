import { describe, expect, it } from 'vitest';
import { broadcastAudience, broadcastResult } from './broadcast';

describe('broadcastAudience', () => {
  it('says how many accounts and how many emails', () => {
    expect(broadcastAudience({ accounts: 12, emails: 9 }, true)).toBe('12 accounts will get this notification, and 9 of them will also get an email.');
    expect(broadcastAudience({ accounts: 1, emails: 1 }, true)).toBe('1 account will get this notification, and 1 of them will also get an email.');
  });

  it('does not mention email when it was not chosen', () => {
    expect(broadcastAudience({ accounts: 12, emails: 9 }, false)).toBe('12 accounts will get this notification. No email will be sent.');
  });
});

describe('broadcastResult', () => {
  it('reports the numbers the server returned', () => {
    expect(broadcastResult({ notified: 12, emailed: 0 })).toBe('Sent to 12 accounts.');
    expect(broadcastResult({ notified: 1, emailed: 1 })).toBe('Sent to 1 account. 1 email was handed to the mail service.');
    expect(broadcastResult({ notified: 12, emailed: 9 })).toBe('Sent to 12 accounts. 9 emails were handed to the mail service.');
  });
});
