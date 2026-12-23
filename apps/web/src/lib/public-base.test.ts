import { describe, expect, it } from 'vitest';
import { resolvePublicBase } from './public-base';

const LOCAL = 'http://localhost:4000';

describe('resolvePublicBase', () => {
  it.each(['demo.trycloudflare.com', '192.168.1.20', 'startova.example'])(
    'sends a page on %s through the same-origin proxy, never to localhost',
    (host) => {
      expect(resolvePublicBase(LOCAL, '/api', host)).toBe('/api');
      expect(resolvePublicBase('http://127.0.0.1:4600', '/feed', host)).toBe('/feed');
    },
  );

  it.each(['localhost', '127.0.0.1', '[::1]'])('keeps the direct address on %s', (host) => {
    expect(resolvePublicBase(LOCAL, '/api', host)).toBe(LOCAL);
  });

  it('respects a relative or a real remote setting', () => {
    expect(resolvePublicBase('/api', '/api', 'demo.trycloudflare.com')).toBe('/api');
    expect(resolvePublicBase('https://api.example.com', '/api', 'app.example.com')).toBe('https://api.example.com');
  });

  it('keeps the configured address on the server, where there is no page', () => {
    expect(resolvePublicBase(LOCAL, '/api', undefined)).toBe(LOCAL);
  });

  it('is not fooled by a hostname that only starts with localhost', () => {
    expect(resolvePublicBase(LOCAL, '/api', 'localhost.example.com')).toBe('/api');
  });
});
