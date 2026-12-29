import { describe, expect, it } from 'vitest';

import { findLookalike, haveUnrelatedNames } from './matching.ts';
import { daysBefore } from './operations.ts';
import { aLine, anEntry, DAY } from './testing/builders.ts';

describe('findLookalike', () => {
  it.each([
    { amount: -1000, days: 40 },
    { amount: -900, days: 2 },
  ])('points out $amount cents, $days days apart from 1000', ({ amount, days }) => {
    const line = aLine('a', amount, { day: daysBefore(DAY, days) });

    expect(findLookalike(anEntry('e', -1000), [line])).toBe(line);
  });

  it.each([
    { amount: -900, days: 20 },
    { amount: -500, days: 0 },
    { amount: 1000, days: 0 },
    { amount: -1000, days: 90 },
  ])('says nothing of $amount cents, $days days apart from 1000', ({ amount, days }) => {
    const line = aLine('a', amount, { day: daysBefore(DAY, days) });

    expect(findLookalike(anEntry('e', -1000), [line])).toBeUndefined();
  });
});

describe('haveUnrelatedNames', () => {
  it.each([
    { payee: 'Café Zoé', label: "at CAFE zoe's", expected: false },
    { payee: 'Frosty', label: 'Ice cream', expected: true },
    { payee: null, label: 'Ice cream', expected: false },
  ])('tells $payee and $label apart: $expected', ({ payee, label, expected }) => {
    const pair = { line: aLine('a', -100, { payee }), entry: anEntry(label, -100) };

    expect(haveUnrelatedNames(pair)).toBe(expected);
  });
});
