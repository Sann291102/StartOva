/** Times, numbers and names as the console writes them. All times are India time. */

const ZONE = 'Asia/Kolkata';
type When = string | number | Date | null | undefined;
const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: ZONE });

export const NONE = '–';

export function clock(at: When, seconds = false): string {
  if (at == null) return NONE;
  return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), timeZone: ZONE });
}
export function date(at: When): string {
  if (at == null) return NONE;
  const d = new Date(at);
  const sameYear = day(d).slice(0, 4) === day(new Date()).slice(0, 4);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: ZONE });
}
/** "Today, 09:12", "Yesterday, 18:02" or "16 Dec, 11:04". */
export function when(at: When, now = new Date()): string {
  if (at == null) return NONE;
  const d = new Date(at);
  const name = day(d) === day(now) ? 'Today' : day(d) === day(new Date(now.getTime() - 86_400_000)) ? 'Yesterday' : date(d);
  return `${name}, ${clock(d)}`;
}
/** How long something is or was: "12 min", "7 h 1 min". */
export function long(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return NONE;
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`;
}
export const ago = (at: When, now = Date.now()) => (at == null ? 'Never' : `${long(now - new Date(at).getTime())} ago`);
export const count = (n: number | null | undefined) => (n == null ? NONE : n.toLocaleString('en-IN'));
export const took = (ms: number | null | undefined) => (ms == null ? NONE : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
export const share = (n: number | null | undefined, digits = 0) => (n == null ? NONE : `${(n * 100).toFixed(digits)}%`);
export const usd = (n: number) => `$${n.toFixed(n !== 0 && n < 1 ? 4 : 2)}`;
export const rupees = (n: number | null | undefined, digits = 0) => (n == null ? NONE : `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
/** An amount in the smallest unit, as the payment provider counts. */
export const money = (minor: number, currency: string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
export const many = (n: number, one: string, more: string) => `${count(n)} ${n === 1 ? one : more}`;
/** "PAPER_TRADING" and "paper-trading" as words. */
export const plain = (code: string | null | undefined) => {
  if (!code) return NONE;
  const s = code.replace(/[_-]+/g, ' ').toLowerCase().trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const EVENTS: Record<string, string> = {
  'runtime.startup': 'Service started', 'runtime.shutdown': 'Service stopped', 'billing.address.billing.updated': 'Billing address changed', 'billing.address.shipping.updated': 'Shipping address changed',
  'user.login.success': 'Signed in', 'user.login.failure': 'Sign-in refused', 'user.login.locked': 'Sign-in locked for a while',
  'session.refresh.success': 'Session renewed', 'session.refresh.failure': 'Session refused', 'session.refresh.reused': 'Copied session refused', 'session.logout': 'Signed out', 'session.revoke_others': 'Other devices signed out',
  'user.signup.success': 'Account created', 'user.email.verified': 'Email verified', 'user.email.verification_resent': 'Verification sent again',
  'user.password_reset.requested': 'Password reset asked', 'user.password_reset.success': 'Password reset', 'user.password_change.success': 'Password changed', 'user.password_change.failure': 'Password change refused',
  'user.google.linked': 'Google added', 'user.google.unlinked': 'Google removed', 'user.phone.linked': 'Phone added', 'user.phone.unlinked': 'Phone removed', 'user.phone.code_requested': 'Phone code asked', 'user.links.password_failed': 'Wrong password for sign-in ways',
  'user.preference.update': 'Setting changed', 'user.profile.update': 'Profile changed', 'user.terms.accepted': 'Terms accepted',
  'account.suspended': 'Account suspended', 'account.restored': 'Account opened again', 'admin.granted': 'Admin right given', 'admin.revoked': 'Admin right taken', 'admin.customer_opened': 'Customer opened',
  'intelligence.access.granted': 'Access given', 'intelligence.access.revoked': 'Access taken away',
  'execution.profile.enabled': 'Profile armed', 'execution.profile.disabled': 'Profile disarmed', 'billing.checkout.created': 'Checkout begun', 'billing.order.paid': 'Payment received', 'billing.order.failed': 'Payment failed', 'billing.order.refunded': 'Payment refunded', 'billing.admin.refund_initiated': 'Refund begun',
};
/** What an operator did, by the route that did it. */
const ACTIONS: ReadonlyArray<[RegExp, string]> = [
  [/orders\/:id\/refund$/, 'Refunded a payment'], [/webhooks\/:eventId\/retry$/, 'Tried a payment message again'], [/notifications\/broadcast$/, 'Sent an announcement'], [/test-send$/, 'Sent a test email'],
  [/intelligence-access\/grant$/, 'Gave access'], [/intelligence-access\/revoke$/, 'Took access away'], [/users\/suspend$/, 'Suspended an account'], [/users\/restore$/, 'Opened an account again'], [/users\/set-admin$/, 'Changed an admin right'],
  [/customers\/:id\/verification$/, 'Sent verification again'], [/customers\/:id\/password-reset$/, 'Sent a password reset'], [/customers\/:id\/sign-out$/, 'Signed out every device'],
  [/operators\/:id\/role$/, 'Changed a role'], [/operators\/:id\/enabled$/, 'Opened or closed an operator'], [/execution\/halt$/, 'Used the emergency stop'], [/execution\/flatten$/, 'Closed all agent positions'],
  [/profiles\/:id\/enabled$/, 'Armed or disarmed a profile'], [/profiles\/:id\/run$/, 'Ran a profile'], [/execution\/profiles$/, 'Changed a profile'], [/agent-trading$/, 'Changed agent paper trading'], [/promote$/, 'Promoted a proposal'], [/reject$/, 'Refused a proposal'],
  [/footprint\/settings$/, 'Changed what footprints are collected'], [/footprint\/shares$/, 'Added a share to the footprints'], [/footprint\/shares\/remove$/, 'Took a share off the footprints'],
  [/learning\/run$/, 'Ran a learning cycle'], [/learning\/validate$/, 'Validated proposals'], [/notebook\/refresh$/, 'Rebuilt the brief'], [/notebook\/reconcile$/, 'Reconciled outcomes'], [/learning-quality\/:templateId\/seen$/, 'Looked at a question'],
  [/perceptors\/:id\/enabled$/, 'Switched a perceptor'], [/proposals\/:id\/resolve$/, 'Answered a proposal'], [/cognition\/run$/, 'Ran a pass'], [/session\/run$/, 'Ran the session check'], [/notifications\/cleanup$/, 'Cleaned old records'],
];

export interface AuditLike { eventType: string; metadata: unknown; user?: { email: string } | null }
const meta = (row: AuditLike) => (row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {});
const word = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);

export function eventName(eventType: string): string {
  return EVENTS[eventType] ?? plain(eventType.replace(/\./g, ' '));
}
export function auditWhat(row: AuditLike): string {
  if (row.eventType !== 'admin.action') return eventName(row.eventType);
  const route = String(meta(row).action ?? '');
  return ACTIONS.find(([r]) => r.test(route))?.[1] ?? `Action ${route}`;
}
export function auditWho(row: AuditLike): string {
  const m = meta(row);
  return word(m.operatorEmail) ?? row.user?.email ?? word(m.email) ?? (word(m.actorId) || word(m.operatorId) ? 'Operator' : 'System');
}
/** What else the row says, in one line. Numbers of rows and people are left out: they help nobody here. */
export function auditDetail(row: AuditLike): string {
  const m = meta(row);
  const asked = m.asked && typeof m.asked === 'object' ? (m.asked as Record<string, unknown>) : {};
  const parts = [word(asked.email), word(asked.title), word(asked.role), typeof asked.halted === 'boolean' ? (asked.halted ? 'Halted' : 'Allowed again') : null, typeof asked.enabled === 'boolean' ? (asked.enabled ? 'On' : 'Off') : null, word(m.reason) && plain(m.reason as string), word(m.refusal) && `Refused: ${m.refusal as string}`, m.result === 'started' ? 'No end recorded' : null];
  return parts.filter(Boolean).join('. ');
}
