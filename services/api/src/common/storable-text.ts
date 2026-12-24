import { BadRequestException, Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';

/**
 * Text that Postgres cannot store: a zero byte, or half of a character that is written in two halves. One of them in a
 * row fails the whole statement, and with it every other row of the same batch.
 */
const UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const EVERY = new RegExp(UNSTORABLE.source, 'g');
const plain = (v: unknown): v is Record<string, unknown> => { const p = v === null || typeof v !== 'object' ? undefined : Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

function holdsUnstorable(value: unknown): boolean {
  if (typeof value === 'string') return UNSTORABLE.test(value);
  if (Array.isArray(value)) return value.some(holdsUnstorable);
  return plain(value) && Object.entries(value).some(([k, v]) => UNSTORABLE.test(k) || holdsUnstorable(v));
}

/** For our own records, which must be kept whatever a caller sent: the bad characters become a visible mark. */
export function storable<T>(value: T): T {
  if (typeof value === 'string') return value.replace(EVERY, '\uFFFD') as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (plain(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [storable(k), storable(v)])) as T;
  return value;
}

/** For what a caller sends: refused in words before it reaches a route, a database or another service. */
@Injectable()
export class StorableTextPipe implements PipeTransform {
  transform(value: unknown, meta: ArgumentMetadata): unknown {
    if (meta.type !== 'custom' && holdsUnstorable(value)) throw new BadRequestException('The text holds a character that cannot be read.');
    return value;
  }
}
