import { describe, expect, it } from 'vitest';

import { daysBefore } from './operations.ts';
import type { Line } from './operations.ts';
import {
  actualCreationKey,
  ADVANCE,
  creationId,
  isEmpty,
  keepOnly,
  keysOf,
  NO_DECISIONS,
} from './plan.ts';
import type { Decisions, Plan } from './plan.ts';
import { makePlan } from './planner.ts';
import type { Situation } from './planner.ts';
import { aLine, anEntry, anEntryOfMine, aSplitLine, aTransfer, DAY } from './testing/builders.ts';

function planOf(situation: Partial<Situation>, decisions: Partial<Decisions> = {}): Plan {
  const everything = {
    entries: [],
    lines: [],
    deletedLinks: new Set<string>(),
    me: 'Me',
    others: ['Lea'],
    ...situation,
  };
  return makePlan(everything, daysBefore(DAY, 30), { ...NO_DECISIONS, ...decisions });
}

function reasons(plan: Plan): string[] {
  return plan.pending.map(({ reason }) => reason.code);
}

describe('makePlan', () => {
  describe('from Actual to Tricount', () => {
    it('creates a split expense with both shares', () => {
      const plan = planOf({ lines: [aSplitLine('a', 2000, -5000)] });

      expect(plan.tricountCreations).toMatchObject([{ kind: 'expense', total: 5000, payer: 'Me' }]);
      expect(plan.tricountCreations[0]?.shares).toStrictEqual(
        new Map([
          ['Me', 3000],
          ['Lea', 2000],
        ]),
      );
    });

    it('shares the rest to the cent between the other members', () => {
      const plan = planOf({ lines: [aSplitLine('a', 2001, -3000)], others: ['Lea', 'Tom'] });

      expect(plan.tricountCreations[0]?.shares).toStrictEqual(
        new Map([
          ['Me', 999],
          ['Lea', 1001],
          ['Tom', 1000],
        ]),
      );
    });

    it('turns a shared refund from a shop into an income', () => {
      const plan = planOf({ lines: [aSplitLine('a', -500, 1000)] });

      expect(plan.tricountCreations).toMatchObject([{ kind: 'income', payer: 'Me' }]);
      expect(plan.tricountCreations[0]?.shares).toStrictEqual(
        new Map([
          ['Me', 500],
          ['Lea', 500],
        ]),
      );
    });

    it('shares only the title, never the bank note', () => {
      const lines = [aSplitLine('a', 1600, -3200), aSplitLine('b', 300, -600, { title: null })];

      expect(planOf({ lines }).tricountCreations).toMatchObject([
        { title: 'Grocer', purpose: 'untitled' },
        { title: null, purpose: 'untitled' },
      ]);
    });

    it('reads money received from the only other member as a reimbursement', () => {
      const plan = planOf({ lines: [aTransfer('a', -8000)] });

      expect(plan.tricountCreations).toMatchObject([{ kind: 'reimbursement', payer: 'Lea' }]);
      expect(plan.tricountCreations[0]?.shares).toStrictEqual(new Map([['Me', 8000]]));
    });

    it('asks who reimbursed when there are several other members', () => {
      const plan = planOf({ lines: [aTransfer('a', -8000)], others: ['Lea', 'Tom'] });

      expect(isEmpty(plan)).toBe(true);
      expect(plan.pending[0]?.options).toStrictEqual(['Lea', 'Tom']);
    });

    it.each([
      { answer: 'lea', kind: 'reimbursement' },
      { answer: ADVANCE, kind: 'expense' },
    ])('waits for an answer on money sent, then obeys "$answer"', ({ answer, kind }) => {
      const lines = [aTransfer('a', 2000)];
      const answered = planOf({ lines }, { answers: new Map([['a', answer]]) });

      expect(reasons(planOf({ lines }))).toStrictEqual(['reimbursement_or_advance']);
      expect(answered.tricountCreations).toMatchObject([{ kind, payer: 'Me' }]);
      expect(answered.tricountCreations[0]?.shares).toStrictEqual(new Map([['Lea', 2000]]));
    });

    it('creates nothing from an unknown answer', () => {
      const plan = planOf({ lines: [aTransfer('a', 2000)] }, { answers: new Map([['a', 'Zoe']]) });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual(['unknown_answer']);
    });

    it.each([
      {
        reason: 'several_shares',
        line: aSplitLine('a', 500, -2000, { split: { total: -2000, tricountParts: 2 } }),
      },
      { reason: 'split_mismatch', line: aSplitLine('a', 3000, -2000) },
      { reason: 'split_mismatch', line: aSplitLine('a', 500, 2000) },
      { reason: 'not_in_tricount', line: aLine('a', -500) },
    ])('puts aside what it cannot translate: $reason', ({ line, reason }) => {
      const plan = planOf({ lines: [line] });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual([reason]);
    });
  });

  describe('from Tricount to Actual', () => {
    it('creates an expense paid by another member', () => {
      const entry = anEntry('cinema', -1200);

      expect(planOf({ entries: [entry] }).actualCreations).toStrictEqual([entry]);
    });

    it.each([
      anEntryOfMine('shopping', 2500),
      anEntry('transfer', -900, { kind: 'reimbursement' }),
    ])('expects from the bank an operation that went through it: $id', (entry) => {
      const plan = planOf({ entries: [entry] });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual(['bank_operation_missing']);
    });

    it('ignores an expense I have no share in', () => {
      const plan = planOf({ entries: [anEntry('without me', 0, { total: 3000 })] });

      expect(isEmpty(plan)).toBe(true);
      expect(plan.pending).toStrictEqual([]);
    });

    it('corrects a plain line when the amount changes', () => {
      const entry = anEntry('e', -1500);
      const line = aLine('a', -1200, { link: 'e' });

      expect(planOf({ entries: [entry], lines: [line] }).corrections).toStrictEqual([
        { line, entry },
      ]);
    });

    it.each<{ name: string; line: Line }>([
      { name: 'a transfer', line: aTransfer('a', -1200, { link: 'e' }) },
      { name: 'a reconciled line', line: aLine('a', -1200, { link: 'e', isLocked: true }) },
    ])('never touches $name when the amount changes', ({ line }) => {
      const plan = planOf({ entries: [anEntry('e', -1500)], lines: [line] });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual(['amount_differs']);
    });

    it('deletes a plain line only', () => {
      const plain = aLine('a', -1200, { link: 'gone' });
      const transfer = aSplitLine('b', 1200, -2400, { link: 'gone-too' });
      const plan = planOf({ lines: [plain, transfer] });

      expect(plan.deletions).toStrictEqual([plain]);
      expect(reasons(plan)).toStrictEqual(['deleted_in_tricount']);
    });
  });

  describe('on the first run', () => {
    it('links existing operations to the closest in time, listed by day', () => {
      const entries = [
        anEntry('near', -400, { day: daysBefore(DAY, 1) }),
        anEntry('far', -400, { day: daysBefore(DAY, 5) }),
      ];
      const lines = [aLine('a', -400), aLine('b', -400, { day: daysBefore(DAY, 6) })];
      const plan = planOf({ entries, lines });

      expect(plan.links.map(({ line, entry }) => [line.id, entry.id])).toStrictEqual([
        ['b', 'far'],
        ['a', 'near'],
      ]);
      expect(plan).toMatchObject({ actualCreations: [], tricountCreations: [], pending: [] });
    });

    it('prefers an operation of the same nature to a closer one', () => {
      const day = daysBefore(DAY, 3);
      const plan = planOf({
        entries: [anEntry('typed', -400), anEntry('sent', -400, { kind: 'reimbursement', day })],
        lines: [aTransfer('a', -400)],
      });

      expect(plan.links.map(({ entry }) => entry.id)).toStrictEqual(['sent']);
    });

    it('links across a rounding cent, and corrects it', () => {
      const pair = { line: aLine('a', -472), entry: anEntry('e', -471) };
      const plan = planOf({ entries: [pair.entry], lines: [pair.line] });

      expect(plan).toMatchObject({ links: [pair], corrections: [pair] });
    });

    it('leaves a rounding cent alone on a bank split', () => {
      const plan = planOf({
        entries: [anEntryOfMine('e', 1806)],
        lines: [aSplitLine('a', 1805, -3611)],
      });

      expect(plan.links).toHaveLength(1);
      expect(plan).toMatchObject({ corrections: [], pending: [] });
    });

    it('links nothing beyond a week', () => {
      const entries = [anEntry('e', -300, { day: daysBefore(DAY, 8) })];

      expect(planOf({ entries, lines: [aLine('a', -300)] }).links).toStrictEqual([]);
    });

    it.each([
      { days: 60, lines: [500], entries: [-200], expected: 700 },
      { days: 33, lines: [500], entries: [-200], expected: 700 },
      { days: 33, lines: [500], entries: [500], expected: 0 },
      { days: 30, lines: [500], entries: [-200], expected: 0 },
    ])('tells the gap that is $days days old: $expected', ({ days, lines, entries, expected }) => {
      const day = daysBefore(DAY, days);
      const plan = planOf({
        lines: lines.map((amount) => aLine('a', amount, { day })),
        entries: entries.map((amount) => anEntry('e', amount, { day })),
      });

      expect(plan.olderGap).toBe(expected);
      expect(keepOnly(plan, new Set()).olderGap).toBe(expected);
    });

    it('ignores what precedes the start date', () => {
      const day = daysBefore(DAY, 60);
      const plan = planOf({
        entries: [anEntry('e', -1200, { day })],
        lines: [aSplitLine('a', 1600, -3200, { day })],
      });

      expect(isEmpty(plan)).toBe(true);
      expect(plan.pending).toStrictEqual([]);
    });
  });

  describe('against duplicates', () => {
    it('needs nothing once synchronized', () => {
      const plan = planOf({
        entries: [anEntry('e', -1200)],
        lines: [aLine('a', -1200, { link: 'e' })],
      });

      expect(isEmpty(plan)).toBe(true);
      expect(plan.pending).toStrictEqual([]);
    });

    it('recognizes an interrupted creation', () => {
      const line = aSplitLine('a', 1600, -3200);
      const created = anEntryOfMine(creationId(line), 1600);

      expect(planOf({ entries: [created], lines: [line] })).toMatchObject({
        links: [{ line, entry: created }],
        tricountCreations: [],
      });
    });

    it('does not bring back a line deleted in Actual', () => {
      const plan = planOf({ entries: [anEntry('e', -1200)], deletedLinks: new Set(['e']) });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual(['deleted_in_actual']);
    });

    it('does not create twice a bank operation split again', () => {
      const plan = planOf({
        entries: [anEntryOfMine('e', 1600)],
        lines: [aSplitLine('new', 2000, -3200)],
        deletedLinks: new Set(['e']),
      });

      expect(isEmpty(plan)).toBe(true);
      expect(reasons(plan)).toStrictEqual(['same_total_other_share']);
    });
  });
});

describe('creationId', () => {
  it('is a version 5 UUID that never changes for a given line', () => {
    // Computed by another implementation: `uuid.uuid5` in Python.
    expect(creationId(aLine('a', 1))).toBe('3db4ac5a-53c2-5fe4-8624-b804276d0f96');
  });
});

describe('keepOnly', () => {
  it('keeps the confirmed actions', () => {
    const entry = anEntry('cinema', -1200);
    const plan = planOf({ entries: [entry], lines: [aSplitLine('a', 1600, -3200)] });

    expect(keepOnly(plan, new Set([actualCreationKey(entry)]))).toMatchObject({
      actualCreations: [entry],
      tricountCreations: [],
    });
  });

  it('keeps a correction only with the link it comes from', () => {
    const plan = planOf({ entries: [anEntry('e', -471)], lines: [aLine('a', -472)] });

    expect(keepOnly(plan, keysOf(plan)).corrections).toHaveLength(1);
    expect(isEmpty(keepOnly(plan, new Set()))).toBe(true);
  });

  it('drops an action whose amount changed since it was shown', () => {
    const shown = keysOf(planOf({ entries: [anEntry('e', -1200)] }));

    expect(isEmpty(keepOnly(planOf({ entries: [anEntry('e', -1500)] }), shown))).toBe(true);
  });
});
