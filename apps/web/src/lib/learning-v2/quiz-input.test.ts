import { describe, expect, it } from 'vitest';
import { moveItem, parseNumberInput } from './quiz-input';

/**
 * Quiz answer inputs (Task 4C). A mis-parsed number is graded as a wrong
 * answer the learner never gave, so the parser refuses anything ambiguous
 * rather than guessing.
 */
describe('parseNumberInput', () => {
  it('reads plain, decimal and negative numbers', () => {
    expect(parseNumberInput('42')).toBe(42);
    expect(parseNumberInput(' 2.5 ')).toBe(2.5);
    expect(parseNumberInput('-3')).toBe(-3);
    expect(parseNumberInput('−3')).toBe(-3);
  });

  it('accepts thousands separators, a rupee sign and a percent sign', () => {
    expect(parseNumberInput('₹1,50,000')).toBe(150000);
    expect(parseNumberInput('1,000.75')).toBe(1000.75);
    expect(parseNumberInput('12.5%')).toBe(12.5);
  });

  it('refuses empty, partial and non-numeric input', () => {
    for (const raw of ['', '  ', 'abc', '1.2.3', '12a', '.', '-', '1e5', 'NaN', 'Infinity']) {
      expect(parseNumberInput(raw), raw).toBeNull();
    }
  });
});

describe('moveItem', () => {
  it('swaps with the neighbour and leaves the input untouched', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(list, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(list).toEqual(['a', 'b', 'c']);
  });

  it('does nothing at either end', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 1, 1)).toBe(list);
  });
});
