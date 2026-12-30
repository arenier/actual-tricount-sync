/** Builders: they fill what a scenario does not care about. Amounts are in cents. */

import type { Entry, Line } from '../operations.ts';

export const DAY = '2026-12-10';

/** An expense paid by Lea, unless `overrides` say otherwise. */
export function anEntry(id: string, amount: number, overrides: Partial<Entry> = {}): Entry {
  return {
    side: 'tricount',
    id,
    day: DAY,
    label: id,
    kind: 'expense',
    total: Math.abs(amount) * 2,
    payer: 'Lea',
    paidByMe: false,
    amount,
    ...overrides,
  };
}

export function anEntryOfMine(id: string, amount: number, overrides: Partial<Entry> = {}): Entry {
  return anEntry(id, amount, { payer: 'Me', paidByMe: true, ...overrides });
}

/** A line typed by hand, unless `overrides` say otherwise. */
export function aLine(id: string, amount: number, overrides: Partial<Line> = {}): Line {
  return {
    side: 'actual',
    id,
    day: DAY,
    label: 'CARD X0000',
    amount,
    title: null,
    link: null,
    isTransfer: false,
    split: null,
    isLocked: false,
    ...overrides,
  };
}

export function aTransfer(id: string, amount: number, overrides: Partial<Line> = {}): Line {
  return aLine(id, amount, { isTransfer: true, ...overrides });
}

/** The part of a split bank operation that feeds the Tricount account. */
export function aSplitLine(
  id: string,
  amount: number,
  total: number,
  overrides: Partial<Line> = {},
): Line {
  return aTransfer(id, amount, {
    split: { total, tricountParts: 1 },
    title: 'Grocer',
    ...overrides,
  });
}
