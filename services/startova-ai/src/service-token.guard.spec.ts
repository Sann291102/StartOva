import { UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { ServiceTokenGuard } from './service-token.guard';

const TOKEN = 'a-sufficiently-long-service-token';

function ctx(header?: string) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers: header === undefined ? {} : { 'x-service-token': header } }),
    }),
  } as never;
}

describe('ServiceTokenGuard', () => {
  const previous = process.env.SERVICE_TOKEN;
  afterEach(() => {
    if (previous === undefined) delete process.env.SERVICE_TOKEN;
    else process.env.SERVICE_TOKEN = previous;
  });

  it('fails closed when the token is unset or short', () => {
    process.env.SERVICE_TOKEN = 'short';
    expect(() => new ServiceTokenGuard().canActivate(ctx(TOKEN))).toThrow(UnauthorizedException);
  });

  it('rejects a missing or wrong header', () => {
    process.env.SERVICE_TOKEN = TOKEN;
    const guard = new ServiceTokenGuard();
    expect(() => guard.canActivate(ctx())).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx('wrong-token-value-that-is-long-enough'))).toThrow(UnauthorizedException);
  });

  it('accepts the matching token', () => {
    process.env.SERVICE_TOKEN = TOKEN;
    expect(new ServiceTokenGuard().canActivate(ctx(TOKEN))).toBe(true);
  });
});
