import { describe, expect, it } from 'vitest';

import { findLookalike, haveUnrelatedNames } from './matching.ts';
import { daysBefore } from './operations.ts';
import { aLine, anEntry, aSplitLine, DAY } from './testing/builders.ts';

describe('findLookalike', () => {
  it.each([
    { amount: -1000, days: 40 },
    { amount: -900, days: 2 },
    { amount: 1000, days: 2 },
  ])('points out $amount cents, $days days apart from 1000', ({ amount, days }) => {
    const line = aLine('a', amount, { day: daysBefore(DAY, days) });

    expect(findLookalike(anEntry('e', -1000), [line])).toBe(line);
  });

  it.each([
    { amount: -900, days: 20 },
    { amount: -500, days: 0 },
    { amount: 1000, days: 20 },
    { amount: -1000, days: 90 },
  ])('says nothing of $amount cents, $days days apart from 1000', ({ amount, days }) => {
    const line = aLine('a', amount, { day: daysBefore(DAY, days) });

    expect(findLookalike(anEntry('e', -1000), [line])).toBeUndefined();
  });

  it.each([
    { label: 'Grocer', rest: 600, expected: 'Grocer' },
    { label: 'Baker', rest: 600, expected: undefined },
    { label: 'Grocer', rest: 500, expected: undefined },
  ])('points out $label, entered apart from $rest more: $expected', ({ label, rest, expected }) => {
    const entries = [anEntry(label, 400), anEntry('Pet food', rest)];

    expect(findLookalike(aSplitLine('a', 1000, -2000), entries)?.id).toBe(expected);
  });
});

describe('haveUnrelatedNames', () => {
  it.each([
    { title: 'Café Zoé', label: "at CAFE zoe's", expected: false },
    { title: 'Frosty', label: 'Ice cream', expected: true },
    { title: null, label: 'Ice cream', expected: false },
  ])('tells $title and $label apart: $expected', ({ title, label, expected }) => {
    const pair = { line: aLine('a', -100, { title }), entry: anEntry(label, -100) };

    expect(haveUnrelatedNames(pair)).toBe(expected);
  });
});
