/** Who an announcement would reach, as the server counted them. */
export interface BroadcastRecipients {
  accounts: number;
  emails: number;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the operator reads before confirming a send. */
export function broadcastAudience({ accounts, emails }: BroadcastRecipients, sendEmail: boolean): string {
  const who = `${count(accounts, 'account', 'accounts')} will get this notification`;
  return sendEmail ? `${who}, and ${emails} of them will also get an email.` : `${who}. No email will be sent.`;
}

/** What the operator reads after it. Emails are handed over here; delivery is recorded in the email log. */
export function broadcastResult({ notified, emailed }: { notified: number; emailed: number }): string {
  const sent = `Sent to ${count(notified, 'account', 'accounts')}.`;
  return emailed ? `${sent} ${count(emailed, 'email was', 'emails were')} handed to the mail service.` : sent;
}
