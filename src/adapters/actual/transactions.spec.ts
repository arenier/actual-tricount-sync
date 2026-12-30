import { describe, expect, it } from 'vitest';

import { Bank } from './transactions.ts';
import type { Transaction } from './transactions.ts';

const BANK = 'bank';
const TRICOUNT = 'tricount';

function aTransaction(id: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    account: BANK,
    date: '2026-12-10',
    amount: -1000,
    notes: null,
    imported_id: null,
    reconciled: false,
    is_parent: false,
    is_child: false,
    parent_id: null,
    transfer_id: null,
    'payee.name': null,
    'payee.transfer_acct': null,
    ...overrides,
  };
}

/** What Actual gives as the payee of a transfer: the other account. */
function transferTo(account: string): Partial<Transaction> {
  return { 'payee.name': account, 'payee.transfer_acct': account };
}

const LINE = aTransaction('line', {
  account: TRICOUNT,
  amount: 1000,
  transfer_id: 'part',
  ...transferTo(BANK),
});
const PARENT = aTransaction('parent', {
  amount: -3000,
  is_parent: true,
  notes: 'CARD X0000',
  'payee.name': 'Grocer',
});
const PART = aTransaction('part', {
  is_child: true,
  parent_id: 'parent',
  transfer_id: 'line',
  ...transferTo(TRICOUNT),
});

describe('Bank', () => {
  it('finds the split operation behind a line', () => {
    expect(new Bank([PART], [PARENT, PART]).toLine(LINE)).toMatchObject({
      label: 'Grocer',
      title: 'Grocer',
      isTransfer: true,
      split: { total: -3000, tricountParts: 1 },
    });
  });

  it('counts the parts that feed the same account', () => {
    const { split } = new Bank([PART], [PARENT, PART, { ...PART, id: 'part-2' }]).toLine(LINE);

    expect(split).toStrictEqual({ total: -3000, tricountParts: 2 });
  });

  it('asks the parts for a payee when the whole operation has none', () => {
    const parent = { ...PARENT, 'payee.name': null };
    const mine = aTransaction('mine', {
      is_child: true,
      parent_id: 'parent',
      'payee.name': 'Shop',
    });

    expect(new Bank([PART], [parent, PART, mine]).toLine(LINE).title).toBe('Shop');
  });

  it.each([
    { name: 'the note typed on the part', note: ' Birthday gift ', title: 'Birthday gift' },
    { name: 'nothing without a note', note: null, title: null },
    { name: 'nothing from a copy of the bank note', note: 'CHEQUE 123', title: null },
    {
      name: 'nothing from a note that holds the one of the bank',
      note: 'CHEQUE 123 +',
      title: null,
    },
  ])('shares $name when there is no payee', ({ note, title }) => {
    const parent = { ...PARENT, 'payee.name': null, notes: 'CHEQUE 123' };
    const part = { ...PART, notes: note };

    expect(new Bank([part], [parent, part]).toLine(LINE).title).toBe(title);
  });

  it('prefers the payee to the note typed on the part', () => {
    const part = { ...PART, notes: 'Birthday gift' };

    expect(new Bank([part], [PARENT, part]).toLine(LINE).title).toBe('Grocer');
  });

  it('never shares the note of another part', () => {
    const parent = { ...PARENT, 'payee.name': null };
    const mine = aTransaction('mine', { is_child: true, parent_id: 'parent', notes: 'Private' });

    expect(new Bank([PART], [parent, PART, mine]).toLine(LINE).title).toBeNull();
  });

  it('shows the bank note of a transfer, without making it a title to share', () => {
    const counterpart = aTransaction('sent', { notes: 'BANK NOTE', ...transferTo(TRICOUNT) });
    const line = { ...LINE, transfer_id: 'sent' };

    expect(new Bank([counterpart], []).toLine(line)).toMatchObject({
      label: 'BANK NOTE',
      title: null,
      split: null,
    });
  });

  it.each([{ reconciled: true }, { is_parent: true }])('locks a line that is %o', (state) => {
    const line = aTransaction('typed', { account: TRICOUNT, ...state });

    expect(new Bank([], []).toLine(line)).toMatchObject({ isLocked: true, isTransfer: false });
  });

  it('reads the link, and ignores the ids of a bank import', () => {
    const bank = new Bank([], []);

    expect(bank.toLine({ ...LINE, imported_id: 'tricount:abc' }).link).toBe('abc');
    expect(bank.toLine({ ...LINE, imported_id: 'bank:abc' }).link).toBeNull();
  });
});
