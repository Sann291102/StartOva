import { SetMetadata } from '@nestjs/common';

/**
 * Which operator may do what. The one list: the guard decides by it, and the
 * console only reads it to leave out what would be refused anyway.
 *
 * The owner may do everything. A route that names no right is the owner's alone,
 * so a new route is closed until somebody decides whose it is.
 */
export const OPERATOR_ROLES = ['owner', 'support', 'billing', 'agents'] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

const EVERY_ROLE: readonly OperatorRole[] = OPERATOR_ROLES;

export const OPERATOR_RIGHTS = {
  /** Overview, health and what is connected. */
  look: EVERY_ROLE,
  /** Find a customer and see their account. */
  people: ['owner', 'support', 'billing'],
  /** Send somebody their links again, or end their sessions. */
  help: ['owner', 'support'],
  /** Every sign-in and every operator action. */
  audit: ['owner', 'support'],
  /** Give or take Intelligence access. */
  access: ['owner'],
  /** Payments, refunds and the messages of Stripe. */
  billing: ['owner', 'billing'],
  /** Announcements and the email texts. */
  messages: ['owner', 'support'],
  /** The paper agents: watch, halt, flatten, run. */
  agents: ['owner', 'agents'],
  /** Let an agent trade, bind it to an account, put what it learned into use. */
  arm: ['owner'],
  /** What the footprint recorder collects on the one data connection. */
  collect: ['owner'],
  /** Suspend an account, admin rights, operators and their roles. */
  accounts: ['owner'],
} as const satisfies Record<string, readonly OperatorRole[]>;
export type OperatorRight = keyof typeof OPERATOR_RIGHTS;

export const isOperatorRole = (value: unknown): value is OperatorRole => OPERATOR_ROLES.includes(value as OperatorRole);

/** An unknown role has no right at all. */
export function mayDo(role: string, right: OperatorRight | undefined): boolean {
  if (!isOperatorRole(role)) return false;
  return role === 'owner' || (right !== undefined && (OPERATOR_RIGHTS[right] as readonly OperatorRole[]).includes(role));
}
export const rightsOf = (role: string): OperatorRight[] => (Object.keys(OPERATOR_RIGHTS) as OperatorRight[]).filter((right) => mayDo(role, right));

export const RIGHT_KEY = 'startova:operator-right';
/** The right a route asks for. On a class it holds for every route that names none itself. */
export const Right = (right: OperatorRight) => SetMetadata(RIGHT_KEY, right);

export const REASON_KEY = 'startova:operator-reason';
/** True when this body needs a reason. */
export type ReasonRule = (body: Record<string, unknown>) => boolean;
/**
 * Every write asks for a reason, unless it says here that it does not: an
 * emergency stop must not wait for words, and starting a harmless job again
 * changes nothing for anybody. It is written down with the operator all the same.
 */
export const ReasonWhen = (rule: ReasonRule) => SetMetadata(REASON_KEY, rule);
export const NoReason = () => ReasonWhen(() => false);

export const READ_KEY = 'startova:operator-read';
/** A POST that only reads, such as a preview. Nothing is written down. */
export const OnlyReads = () => SetMetadata(READ_KEY, true);

/** Who stands behind an admin request. Set by the guard, never by the caller. */
export interface AdminActor {
  id: string;
  email: string | null;
  role: OperatorRole;
}
