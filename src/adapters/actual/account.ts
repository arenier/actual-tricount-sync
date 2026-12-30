/** Reads and writes the lines of the Tricount account. */

import * as api from '@actual-app/api';
import { z } from 'zod';

import type { Cents, Entry, Line } from '../../planning/operations.ts';
import { creationId } from '../../planning/plan.ts';
import type { Plan } from '../../planning/plan.ts';
import { Bank, LINK_PREFIX, linkOf, transactionSchema } from './transactions.ts';
import type { Transaction } from './transactions.ts';

const FIELDS = Object.keys(transactionSchema.shape);

export interface AccountContent {
  readonly lines: readonly Line[];
  /** Ids of the entries whose line was deleted. */
  readonly deletedLinks: ReadonlySet<string>;
  readonly balance: Cents;
}

/** What `init` returns: the internal messages of Actual, wider than its public functions. */
export type Internals = Awaited<ReturnType<typeof api.init>>;

async function select(query: ReturnType<typeof api.q>): Promise<Transaction[]> {
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- made by `api.q`
  const answer = await api.aqlQuery(query.select(FIELDS).options({ splits: 'all' }));
  return z.object({ data: z.array(transactionSchema) }).parse(answer).data;
}

export class ActualAccount {
  readonly #internals: Internals;
  readonly #id: string;

  constructor(internals: Internals, id: string) {
    this.#internals = internals;
    this.#id = id;
  }

  async read(): Promise<AccountContent> {
    const transactions = api.q('transactions');
    const all = await select(transactions.filter({ account: this.#id }));
    const deleted = await select(
      transactions.filter({ account: this.#id, tombstone: true }).withDead(),
    );
    // Whole operations: the parts of a split one are only its detail.
    const whole = all.filter((transaction) => !transaction.is_child);

    const counterpartIds = whole.flatMap((t) => t.transfer_id ?? []);
    const counterparts = await select(transactions.filter({ id: { $oneof: counterpartIds } }));
    const parentIds = counterparts.flatMap((t) => (t.is_child ? (t.parent_id ?? []) : []));
    const families = await select(
      transactions.filter({
        $or: [{ id: { $oneof: parentIds } }, { parent_id: { $oneof: parentIds } }],
      }),
    );
    const bank = new Bank(counterparts, families);
    return {
      lines: whole.map((transaction) => bank.toLine(transaction)),
      deletedLinks: new Set(deleted.flatMap((transaction) => linkOf(transaction) ?? [])),
      balance: whole.reduce((sum, { amount }) => sum + amount, 0),
    };
  }

  async apply(plan: Plan, noteOf: (entry: Entry) => string): Promise<void> {
    const updates = new Map<string, { id: string; imported_id?: string; amount?: Cents }>();
    const update = (line: Line, fields: { imported_id?: string; amount?: Cents }) =>
      updates.set(line.id, { ...updates.get(line.id), id: line.id, ...fields });
    for (const { line, entry } of plan.links) {
      update(line, { imported_id: LINK_PREFIX + entry.id });
    }
    for (const { line } of plan.tricountCreations) {
      update(line, { imported_id: LINK_PREFIX + creationId(line) });
    }
    for (const { line, entry } of plan.corrections) {
      update(line, { amount: entry.amount });
    }

    if (updates.size > 0 || plan.deletions.length > 0) {
      await this.#internals.send('transactions-batch-update', {
        updated: [...updates.values()],
        deleted: plan.deletions.map(({ id }) => ({ id })),
        // Otherwise the other side, the bank operation, takes the note of the line.
        runTransfers: false,
      });
    }
    if (plan.actualCreations.length > 0) {
      // The rules of Actual run on them and pick the category.
      await api.addTransactions(
        this.#id,
        plan.actualCreations.map((entry) => ({
          date: entry.day,
          amount: entry.amount,
          // No payee: a label of Tricount says what was bought, seldom where.
          notes: noteOf(entry),
          imported_id: LINK_PREFIX + entry.id,
          cleared: true,
        })),
      );
    }
    // Closing the budget sends the changes too, but says nothing when it fails.
    await api.sync();
  }
}
