import { describe, expect, it } from 'vitest';
import nextConfig from './next.config.mjs';

/** What a page of ours may ask the device for. */
describe('Permissions-Policy', () => {
  it('lets our own pages use the microphone for Tara, and nobody anything else', async () => {
    const rules = await nextConfig.headers();
    const policy = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy').value;
    expect(policy).toContain('microphone=(self)');
    for (const feature of ['camera', 'geolocation', 'payment', 'usb', 'display-capture']) expect(policy).toContain(`${feature}=()`);
  });
});
