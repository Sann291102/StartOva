import 'reflect-metadata';
import { GoneException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { CapabilityGuard } from '../entitlements/capability.guard';
import { SentinelIntelligenceController } from '../sentinel-intelligence/sentinel-intelligence.controller';
import { SentinelController } from './sentinel.controller';
import { SentinelPyProxyController } from './sentinel-py.proxy.controller';
import { SentinelPyController } from './sentinel-py.controller';
import { SENTINEL_RETIRED_MESSAGE, SentinelRetiredGuard, sentinelCustomerRetired } from './sentinel-retired';

const saved = process.env.SENTINEL_CUSTOMER_SURFACE;
afterEach(() => {
  if (saved === undefined) delete process.env.SENTINEL_CUSTOMER_SURFACE;
  else process.env.SENTINEL_CUSTOMER_SURFACE = saved;
});

describe('sentinelCustomerRetired', () => {
  it('is retired unless the switch says on', () => {
    expect(sentinelCustomerRetired({})).toBe(true);
    expect(sentinelCustomerRetired({ SENTINEL_CUSTOMER_SURFACE: '' })).toBe(true);
    expect(sentinelCustomerRetired({ SENTINEL_CUSTOMER_SURFACE: 'off' })).toBe(true);
    expect(sentinelCustomerRetired({ SENTINEL_CUSTOMER_SURFACE: 'true' })).toBe(true);
    expect(sentinelCustomerRetired({ SENTINEL_CUSTOMER_SURFACE: 'on' })).toBe(false);
    expect(sentinelCustomerRetired({ SENTINEL_CUSTOMER_SURFACE: ' ON ' })).toBe(false);
  });
});

describe('SentinelRetiredGuard', () => {
  it('answers 410 with where the feature went', () => {
    delete process.env.SENTINEL_CUSTOMER_SURFACE;
    let err: unknown;
    try {
      new SentinelRetiredGuard().canActivate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GoneException);
    const res = (err as GoneException).getResponse() as Record<string, unknown>;
    expect((err as GoneException).getStatus()).toBe(410);
    expect(res.message).toBe(SENTINEL_RETIRED_MESSAGE);
    expect(res.movedTo).toBe('/intelligence');
  });

  it('lets the request through when rolled back', () => {
    process.env.SENTINEL_CUSTOMER_SURFACE = 'on';
    expect(new SentinelRetiredGuard().canActivate()).toBe(true);
  });

  it('runs after sign-in and before the entitlement check on every customer controller', () => {
    for (const ctrl of [SentinelController, SentinelPyProxyController, SentinelIntelligenceController]) {
      expect(Reflect.getMetadata(GUARDS_METADATA, ctrl)).toEqual([AuthGuard, SentinelRetiredGuard, CapabilityGuard]);
    }
  });

  it('leaves the internal service-token route alone', () => {
    const guards = (Reflect.getMetadata(GUARDS_METADATA, SentinelPyController) ?? []) as unknown[];
    expect(guards).not.toContain(SentinelRetiredGuard);
  });
});
