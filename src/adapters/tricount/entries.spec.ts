import { describe, expect, it } from 'vitest';

import type { Creation } from '../../planning/plan.ts';
import { creationId } from '../../planning/plan.ts';
import { aLine } from '../../planning/testing/builders.ts';
import { SyncError } from '../../sync/sync-error.ts';
import { registrySchema } from './api.ts';
import { findMember, membersOf, toEntries, toNewEntry } from './entries.ts';
import { anOperation, aRegistry, LEA, ME, TOM } from './testing/registry.ts';
import type { Operation } from './testing/registry.ts';

function read(...operations: Operation[]) {
  const registry = registrySchema.parse(aRegistry(operations.map((o) => anOperation(o))));
  return toEntries(registry, findMember(membersOf(registry), 'alex'), 'Europe/Paris');
}

describe('toEntries', () => {
  it.each<Operation & { effect: number }>([
    {
      name: 'I pay for three',
      amount: '-60',
      payer: ME,
      shares: { [ME]: '-20', [LEA]: '-20', [TOM]: '-20' },
      effect: 4000,
    },
    {
      name: 'Lea pays',
      amount: '-30',
      payer: LEA,
      shares: { [ME]: '-10', [LEA]: '-20' },
      effect: -1000,
    },
    { name: 'I advance it all', amount: '-50', payer: ME, shares: { [LEA]: '-50' }, effect: 5000 },
    {
      name: 'without me',
      amount: '-30',
      payer: LEA,
      shares: { [LEA]: '-15', [TOM]: '-15' },
      effect: 0,
    },
    {
      name: 'I receive an income',
      amount: '60',
      payer: ME,
      shares: { [ME]: '20', [LEA]: '20', [TOM]: '20' },
      type: 'INCOME',
      effect: -4000,
    },
    {
      name: 'Lea receives an income',
      amount: '60',
      payer: LEA,
      shares: { [ME]: '20', [LEA]: '40' },
      type: 'INCOME',
      effect: 2000,
    },
    {
      name: 'I reimburse',
      amount: '15',
      payer: ME,
      shares: { [LEA]: '15', [ME]: '0' },
      type: 'BALANCE',
      effect: 1500,
    },
    {
      name: 'I am reimbursed',
      amount: '15',
      payer: LEA,
      shares: { [ME]: '15', [LEA]: '0' },
      type: 'BALANCE',
      effect: -1500,
    },
    {
      name: 'I reimburse, stored as negative',
      amount: '-15',
      payer: ME,
      shares: { [LEA]: '-15' },
      type: 'BALANCE',
      effect: 1500,
    },
    {
      name: 'I am reimbursed, stored as negative',
      amount: '-15',
      payer: LEA,
      shares: { [ME]: '-15' },
      type: 'BALANCE',
      effect: -1500,
    },
  ])('gives its effect on my balance: $name', ({ effect, ...operation }) => {
    expect(read(operation)).toMatchObject({ entries: [{ amount: effect }], anomalies: [] });
  });

  it('ignores inactive operations', () => {
    const deleted = { name: 'deleted', amount: '-60', payer: ME, shares: { [LEA]: '-60' } };

    expect(read({ ...deleted, status: 'INACTIVE' })).toStrictEqual({ entries: [], anomalies: [] });
  });

  it('reports shares that miss the total', () => {
    const shares = { [ME]: '-3.33', [LEA]: '-3.33', [TOM]: '-3.33' };

    expect(read({ name: 'uneven', amount: '-10', payer: ME, shares }).anomalies).toStrictEqual([
      { label: 'uneven', day: '2026-12-01', gap: 1 },
    ]);
  });

  it('gives the local day', () => {
    const late = { name: 'late', amount: '-10', payer: LEA, shares: { [ME]: '-10' } };

    expect(read({ ...late, date: '2026-12-01 23:30:00.000000' }).entries).toMatchObject([
      { day: '2026-12-02' },
    ]);
  });
});

describe('findMember', () => {
  const members = [
    { uuid: ME, name: 'Alex' },
    { uuid: LEA, name: 'ALEX' },
    { uuid: TOM, name: 'Tom' },
  ];

  it.each([
    { name: 'Zoe', code: 'member_not_found' },
    { name: 'Alex', code: 'member_ambiguous' },
  ] as const)('refuses "$name": $code', ({ name, code }) => {
    expect(() => findMember(members, name)).toThrow(
      new SyncError(code, { name, names: 'Alex, ALEX, Tom' }),
    );
  });
});

describe('toNewEntry', () => {
  it.each<Pick<Creation, 'kind' | 'payer' | 'shares'> & { effect: number; stored: string }>([
    {
      kind: 'expense',
      payer: 'Alex',
      shares: new Map([
        ['Alex', 999],
        ['Lea', 1001],
      ]),
      effect: 1001,
      stored: '-20.00',
    },
    {
      kind: 'income',
      payer: 'Alex',
      shares: new Map([
        ['Alex', 999],
        ['Lea', 1001],
      ]),
      effect: -1001,
      stored: '20.00',
    },
    {
      kind: 'reimbursement',
      payer: 'Lea',
      shares: new Map([['Alex', 2000]]),
      effect: -2000,
      stored: '-20.00',
    },
  ])('has the intended effect once read back: $kind', ({ kind, payer, shares, effect, stored }) => {
    const line = aLine('a', effect, { label: 'BANK NOTE' });
    const total = [...shares.values()].reduce((sum, share) => sum + share, 0);
    const creation = {
      line,
      purpose: 'untitled',
      kind,
      total,
      payer,
      title: null,
      shares,
    } as const;
    const sent = toNewEntry(creation, 'Grocer', registrySchema.parse(aRegistry()));

    expect(JSON.stringify(sent)).not.toContain('BANK NOTE');
    expect(
      read({
        name: sent.uuid,
        amount: sent.amount.value,
        payer: sent.membership_uuid_owner,
        shares: Object.fromEntries(
          sent.allocations.map((share) => [share.membership_uuid, share.amount.value]),
        ),
        type: sent.type_transaction,
        date: sent.date,
      }),
    ).toMatchObject({
      entries: [{ id: creationId(line), day: line.day, amount: effect, total }],
      anomalies: [],
    });
    expect(sent).toMatchObject({ description: 'Grocer', amount: { value: stored } });
  });
});
