import { describe, expect, it } from 'vitest';
import { requireProductionSettings } from './production-settings';

const complete = { NODE_ENV: 'production', DHAN_LIVE_URL: 'http://live-feed:4600', FRONTEND_URL: 'https://a.example.com', EMAIL_HOST: 'h', EMAIL_USERNAME: 'u', EMAIL_PASSWORD: 'p' };

describe('requireProductionSettings', () => {
  it('starts with everything set', () => {
    expect(() => requireProductionSettings(complete)).not.toThrow();
  });

  it.each(['DHAN_LIVE_URL', 'FRONTEND_URL', 'EMAIL_HOST'])('refuses a production start without %s and names it', (name) => {
    expect(() => requireProductionSettings({ ...complete, [name]: '' })).toThrow(new RegExp(name));
  });

  it('names everything that is missing at once', () => {
    expect(() => requireProductionSettings({ NODE_ENV: 'production' })).toThrow(/DHAN_LIVE_URL[\s\S]*FRONTEND_URL[\s\S]*EMAIL_HOST/);
  });

  it('asks for nothing outside production', () => {
    expect(() => requireProductionSettings({})).not.toThrow();
  });
});
