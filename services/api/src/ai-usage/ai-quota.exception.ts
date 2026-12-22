import { HttpException, HttpStatus } from '@nestjs/common';

export interface AiQuotaState {
  /** Which allowance ran out. */
  metric: 'requests' | 'tokens';
  limit: number;
  used: number;
  /** ISO instant the allowance resets (next midnight, Asia/Kolkata). */
  resetsAt: string;
}

/**
 * 429 when a customer's daily AI allowance is spent.
 *
 * The body carries `code: 'ai_quota_exhausted'` and the reset time, so the
 * client can say exactly when the assistant is available again. It is
 * distinct from the per-minute throttle's 429, which has no `code`.
 */
export class AiQuotaExceededException extends HttpException {
  constructor(readonly state: AiQuotaState) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: 'ai_quota_exhausted',
        message:
          state.metric === 'requests'
            ? `You have used today's ${state.limit} AI requests. They reset at midnight India time.`
            : `You have used today's AI allowance of ${state.limit.toLocaleString('en-IN')} tokens. It resets at midnight India time.`,
        ...state,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
