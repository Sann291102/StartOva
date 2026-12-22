/**
 * Profile picture validation. The browser resizes the picture before upload,
 * so a real one is a few kilobytes; anything over the cap is refused.
 *
 * Only PNG, JPEG and WebP are accepted, and the type is decided by the file's
 * own leading bytes, never by what the client says it is. SVG (which can carry
 * script) and every other format are refused. The declared type must match
 * the sniffed one, so a mislabelled upload is refused rather than corrected.
 */

export const AVATAR_MAX_BYTES = 64 * 1024;
export const AVATAR_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AvatarMime = (typeof AVATAR_MIMES)[number];

/** Base64 of AVATAR_MAX_BYTES is 4/3 as long, plus padding. */
export const AVATAR_MAX_BASE64_CHARS = Math.ceil(AVATAR_MAX_BYTES / 3) * 4;

export class AvatarError extends Error {}

/** The image type the bytes themselves say, or null when it is none we accept. */
export function sniffImageMime(bytes: Uint8Array): AvatarMime | null {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) {
    return 'image/png';
  }
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && // RIFF
    at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50 // WEBP
  ) {
    return 'image/webp';
  }
  return null;
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decodes and checks an upload. Throws AvatarError with a customer-safe message. */
export function parseAvatar(declaredMime: string, base64: string): { mime: AvatarMime; bytes: Buffer } {
  if (!(AVATAR_MIMES as readonly string[]).includes(declaredMime)) throw new AvatarError('Use a PNG, JPEG or WebP picture.');
  if (!base64 || base64.length > AVATAR_MAX_BASE64_CHARS || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
    throw new AvatarError('The picture could not be read, or it is larger than 64 KB.');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > AVATAR_MAX_BYTES) throw new AvatarError('The picture is larger than 64 KB.');
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) throw new AvatarError('Use a PNG, JPEG or WebP picture.');
  if (sniffed !== declaredMime) throw new AvatarError('The picture is not the type it claims to be.');
  return { mime: sniffed, bytes };
}
