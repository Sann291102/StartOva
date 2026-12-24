import { BadRequestException, CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Observable, catchError, from, mergeMap, tap, throwError } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { READ_KEY, REASON_KEY, type AdminActor, type ReasonRule } from './operator-rights';

export const REASON_MIN = 5;
export const REASON_MAX = 500;
export const ADMIN_ACTION = 'admin.action';
/** Enough to see what was asked, not a copy of a letter. */
const VALUE_MAX = 120;
const FIELDS_MAX = 20;
const NEVER = /pass|secret|token|code|key/i;

interface AdminRequest {
  method: string;
  route?: { path?: string };
  params?: Record<string, string>;
  body?: unknown;
  ip?: string;
  headers?: Record<string, string | undefined>;
  adminActor?: AdminActor;
  adminClient?: { ip: string | null; agent: string | null };
}

/**
 * The one place where what an operator does is written down: who, what, why, and
 * how it ended. It works on every route behind `AdminAccessGuard`, so a new write
 * cannot forget it.
 *
 * The row is written BEFORE the action. If it cannot be written, nothing happens:
 * money must not leave without a name. The outcome is added afterwards.
 */
@Injectable()
export class AdminActionInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AdminActionInterceptor.name);
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const actor = req.adminActor;
    const handler = context.getHandler();
    if (!actor || req.method === 'GET' || req.method === 'HEAD' || Reflect.getMetadata(READ_KEY, handler)) return next.handle();

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const rule = Reflect.getMetadata(REASON_KEY, handler) as ReasonRule | undefined;
    if ((!rule || rule(body)) && reason.length < REASON_MIN) throw new BadRequestException(`Write why, in at least ${REASON_MIN} characters.`);
    if (reason.length > REASON_MAX) throw new BadRequestException(`The reason may have ${REASON_MAX} characters.`);

    const metadata = {
      action: `${req.method} ${req.route?.path ?? 'unknown'}`,
      operatorId: actor.id,
      operatorEmail: actor.email,
      role: actor.role,
      reason: reason || null,
      // The address of the route last: a field of the body must not name somebody else.
      asked: { ...shortFields(body), ...req.params },
    };
    return from(this.prisma.auditEvent.create({ data: { eventType: ADMIN_ACTION, ip: req.adminClient?.ip ?? req.ip, userAgent: req.adminClient?.agent ?? req.headers?.['user-agent'], metadata: { ...metadata, result: 'started' } }, select: { id: true } })).pipe(
      mergeMap(({ id }) =>
        next.handle().pipe(
          tap((answer: unknown) => this.finish(id, { ...metadata, result: 'done', answer: shortFields(answer && typeof answer === 'object' ? (answer as Record<string, unknown>) : {}) })),
          catchError((err: unknown) => {
            this.finish(id, { ...metadata, result: 'refused', refusal: (err instanceof Error ? err.message : 'unknown fault').slice(0, 200) });
            return throwError(() => err);
          }),
        ),
      ),
    );
  }

  /** The answer does not wait for this. Left at "started", the row still names the operator. */
  private finish(id: string, metadata: Prisma.InputJsonObject): void {
    this.prisma.auditEvent.update({ where: { id }, data: { metadata } }).catch((err: unknown) => this.logger.warn(`outcome of an admin action was not written: ${err instanceof Error ? err.message : 'unknown fault'}`));
  }
}

function shortFields(body: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(body).slice(0, FIELDS_MAX)) {
    if (name === 'reason' || NEVER.test(name)) continue;
    if (typeof value === 'string') out[name.slice(0, 40)] = value.slice(0, VALUE_MAX);
    else if (typeof value === 'number' || typeof value === 'boolean') out[name.slice(0, 40)] = value;
  }
  return out;
}
