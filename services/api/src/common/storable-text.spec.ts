import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { StorableTextPipe, storable } from './storable-text';

const zero = 'a\u0000b';
const half = 'a\uD83Db';

describe('text that cannot be stored', () => {
  const pipe = new StorableTextPipe();
  it('is refused wherever it stands', () => {
    for (const value of [zero, half, { a: zero }, { a: [{ b: half }] }, { [zero]: 1 }]) expect(() => pipe.transform(value, { type: 'body' }), JSON.stringify(value)).toThrow(BadRequestException);
  });
  it('leaves everything else as it was sent', () => {
    for (const value of ['', 'తెలుగు 📈 \n\t', '\\u0000 in letters', 7, null, undefined, { a: ['x', { b: 1 }] }]) expect(pipe.transform(value, { type: 'body' })).toBe(value);
  });
  it('is marked in our own records, so the row is kept', () => {
    const at = new Date();
    expect(storable({ path: '/x', params: { id: zero }, tags: [half, '📈'], at, n: 1, none: null })).toEqual({ path: '/x', params: { id: 'a\uFFFDb' }, tags: ['a\uFFFDb', '📈'], at, n: 1, none: null });
  });
});
