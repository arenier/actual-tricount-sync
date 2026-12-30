/** From the transactions of Actual to the domain. */

import { z } from 'zod';

import type { Line, Split } from '../../planning/operations.ts';

/** In the `imported_id` of a line. */
export const LINK_PREFIX = 'tricount:';

export const transactionSchema = z.object({
  id: z.string(),
  account: z.string(),
  date: z.string(),
  amount: z.number(),
  notes: z.string().nullable(),
  imported_id: z.string().nullable(),
  reconciled: z.boolean(),
  is_parent: z.boolean(),
  is_child: z.boolean(),
  parent_id: z.string().nullable(),
  transfer_id: z.string().nullable(),
  'payee.name': z.string().nullable(),
  'payee.transfer_acct': z.string().nullable(),
});
export type Transaction = z.infer<typeof transactionSchema>;

export function linkOf({ imported_id: id }: Transaction): string | null {
  return id?.startsWith(LINK_PREFIX) === true ? id.slice(LINK_PREFIX.length) : null;
}

/** The payee of a transfer is the other account: not a name to show, nor to share. */
function payeeOf(transaction: Transaction): string | undefined {
  const name = transaction['payee.transfer_acct'] === null ? transaction['payee.name'] : null;
  return firstText(name);
}

function firstText(...values: (string | null | undefined)[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.trim() !== '');
}

/**
 * What the user typed on the part that feeds the Tricount account. Splitting can copy the note of
 * the bank there: that one is not for others to read.
 */
function typedNoteOf(part: Transaction, { notes }: Transaction): string | undefined {
  const typed = firstText(part.notes)?.trim();
  const bankNote = firstText(notes)?.trim();
  return bankNote !== undefined && typed?.includes(bankNote) === true ? undefined : typed;
}

/** The bank operation behind some lines, and the operations it is split into. */
export class Bank {
  readonly #byId: ReadonlyMap<string, Transaction>;
  readonly #partsOf: ReadonlyMap<string | null, readonly Transaction[]>;

  constructor(counterparts: readonly Transaction[], families: readonly Transaction[]) {
    this.#byId = new Map([...counterparts, ...families].map((t) => [t.id, t]));
    this.#partsOf = Map.groupBy(
      families.filter((t) => t.is_child),
      (t) => t.parent_id,
    );
  }

  toLine(transaction: Transaction): Line {
    const counterpart = this.#find(transaction.transfer_id);
    const parent = counterpart?.is_child === true ? this.#find(counterpart.parent_id) : undefined;
    const origin = parent ?? counterpart ?? transaction;
    const parts = parent === undefined ? [] : (this.#partsOf.get(parent.id) ?? []);
    // A split operation may have no payee of its own: its parts are then asked.
    const payee = firstText(payeeOf(origin), ...parts.map((part) => payeeOf(part)));
    const title = payee ?? (parent && counterpart ? typedNoteOf(counterpart, parent) : undefined);
    const split: Split | null = parent
      ? {
          total: parent.amount,
          tricountParts: parts.filter((p) => p['payee.transfer_acct'] === transaction.account)
            .length,
        }
      : null;
    return {
      side: 'actual',
      id: transaction.id,
      day: transaction.date,
      label: firstText(title, transaction.notes, origin.notes) ?? '',
      amount: transaction.amount,
      title: title ?? null,
      link: linkOf(transaction),
      isTransfer: transaction.transfer_id !== null,
      split,
      isLocked: transaction.is_parent || transaction.reconciled,
    };
  }

  #find(id: string | null): Transaction | undefined {
    return id === null ? undefined : this.#byId.get(id);
  }
}
