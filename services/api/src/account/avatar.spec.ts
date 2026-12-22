import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES, AvatarError, parseAvatar, sniffImageMime } from './avatar';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const b64 = (b: Buffer) => b.toString('base64');

describe('profile picture validation', () => {
  it('recognises PNG, JPEG and WebP by their own bytes', () => {
    expect(sniffImageMime(PNG)).toBe('image/png');
    expect(sniffImageMime(JPEG)).toBe('image/jpeg');
    expect(sniffImageMime(WEBP)).toBe('image/webp');
    expect(sniffImageMime(SVG)).toBeNull();
    expect(sniffImageMime(Buffer.from('GIF89a......'))).toBeNull();
  });

  it('accepts a real picture whose declared type matches', () => {
    expect(parseAvatar('image/png', b64(PNG)).mime).toBe('image/png');
    expect(parseAvatar('image/webp', b64(WEBP)).bytes.equals(WEBP)).toBe(true);
  });

  it('refuses SVG whatever it is labelled', () => {
    expect(() => parseAvatar('image/svg+xml', b64(SVG))).toThrow(AvatarError);
    expect(() => parseAvatar('image/png', b64(SVG))).toThrow(AvatarError);
  });

  it('refuses a picture labelled as another type', () => {
    expect(() => parseAvatar('image/jpeg', b64(PNG))).toThrow(/not the type it claims/);
  });

  it('refuses anything over 64 KB, and malformed base64', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(AVATAR_MAX_BYTES)]);
    expect(() => parseAvatar('image/png', b64(big))).toThrow(AvatarError);
    expect(() => parseAvatar('image/png', 'not base64!')).toThrow(AvatarError);
    expect(() => parseAvatar('image/png', '')).toThrow(AvatarError);
    expect(() => parseAvatar('image/png', 'data:image/png;base64,' + b64(PNG))).toThrow(AvatarError);
  });
});
