import { api } from './api';
import type { OrderStatus } from './payments';

/**
 * Browser client for `GET /account/overview` and the profile picture routes.
 * Everything shown on Profile comes from here: the server decides whether a
 * subscription grants access, when it ends and how long is left. The page
 * only formats what it is given.
 */

export type AccessState = 'active' | 'grace' | 'paused' | 'past_due' | 'expired' | 'canceled';
export type RenewalMode = 'auto' | 'ends' | 'manual' | 'none';

export interface AccountSubscription {
  id: string;
  planCode: string;
  plan: string;
  isAddOn: boolean;
  state: AccessState;
  source: 'payment' | 'granted';
  renewal: RenewalMode;
  canCancel: boolean;
  canResume: boolean;
  activatedAt: string;
  expiresAt: string | null;
  accessEndsAt: string | null;
  remainingSeconds: number | null;
  /** A higher plan runs first; these days begin then. */
  waitsUntil?: string | null;
  endedAt: string | null;
}

export interface AccountPayment {
  id: string;
  itemId: string;
  label: string;
  kind: 'one_time' | 'recurring';
  status: OrderStatus;
  currency: string;
  totalMinor: number;
  taxMinor: number;
  refundedMinor: number;
  failureReason: string | null;
  paidAt: string | null;
  createdAt: string;
  hostedInvoiceUrl: string | null;
}

export interface AccountOverview {
  serverTime: string;
  identity: {
    accountId: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    emailVerified: boolean;
    createdAt: string;
    status: 'active' | 'locked';
    lockedUntil: string | null;
    avatarUpdatedAt: string | null;
  };
  current: AccountSubscription[];
  addOns: AccountSubscription[];
  grants: Array<{ capability: string; grantedAt: string; expiresAt: string | null }>;
  history: AccountSubscription[];
  payments: AccountPayment[];
  limits: { history: number; payments: number };
}

export function fetchAccountOverview(): Promise<AccountOverview> {
  return api('/account/overview');
}

export async function fetchAvatarDataUrl(): Promise<string | null> {
  try {
    const a = (await api('/account/avatar')) as { mime: string; data: string };
    // Only the three types the server accepts are turned into an image URL.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(a.mime)) return null;
    return `data:${a.mime};base64,${a.data}`;
  } catch {
    return null;
  }
}

export function uploadAvatar(mime: string, data: string): Promise<{ updatedAt: string }> {
  return api('/account/avatar', { method: 'PUT', body: JSON.stringify({ mime, data }) });
}

export function deleteAvatar(): Promise<{ deleted: true }> {
  return api('/account/avatar', { method: 'DELETE' });
}

export function updateName(firstName: string, lastName: string): Promise<unknown> {
  return api('/auth/me', { method: 'PATCH', body: JSON.stringify({ firstName, lastName }) });
}

/** The longest side of a stored picture; the browser scales down to this before upload. */
export const AVATAR_SIDE = 256;
const AVATAR_MAX_BYTES = 64 * 1024;

/**
 * Scales a chosen picture to at most AVATAR_SIDE pixels and re-encodes it, so
 * the upload is small and any metadata in the original (location, camera) is
 * dropped. Tries WebP, then JPEG at falling quality, until it fits 64 KB.
 */
export async function preparePicture(file: File): Promise<{ mime: string; data: string }> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Use a PNG, JPEG or WebP picture.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, AVATAR_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot prepare the picture.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  for (const [mime, quality] of [['image/webp', 0.85], ['image/jpeg', 0.85], ['image/jpeg', 0.7], ['image/jpeg', 0.5]] as const) {
    const dataUrl = canvas.toDataURL(mime, quality);
    if (!dataUrl.startsWith(`data:${mime};base64,`)) continue; // the browser fell back to PNG
    const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if ((data.length * 3) / 4 <= AVATAR_MAX_BYTES) return { mime, data };
  }
  throw new Error('The picture is still larger than 64 KB after resizing. Try a simpler picture.');
}

/** "12 days 4 hours", "3 hours 20 minutes", "under a minute", from a server-computed count. */
export function formatRemaining(seconds: number): string {
  if (seconds < 60) return 'under a minute';
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (d > 0) return h > 0 ? `${part(d, 'day')} ${part(h, 'hour')}` : part(d, 'day');
  if (h > 0) return m > 0 ? `${part(h, 'hour')} ${part(m, 'minute')}` : part(h, 'hour');
  return part(m, 'minute');
}
