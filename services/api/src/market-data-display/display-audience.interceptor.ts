import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { productUserId } from '../telemetry/api-call.interceptor';
import { DisplayAudienceService } from './display-audience.service';

/**
 * Notes each signed-in customer once per day (see DisplayAudienceService).
 *
 * Interceptors run after guards, so `req.user` is already the verified JWT
 * principal; nothing from the body, query or path is read. Operators are
 * excluded by `productUserId`, the same rule the telemetry interceptor uses.
 */
@Injectable()
export class DisplayAudienceInterceptor implements NestInterceptor {
  constructor(private readonly audience: DisplayAudienceService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<{ user?: { sub?: string; userId?: string } }>();
      const userId = productUserId(req.user);
      if (userId) this.audience.note(userId);
    }
    return next.handle();
  }
}
