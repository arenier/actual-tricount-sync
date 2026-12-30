/** Seeds and reads a budget through the official API of Actual. Amounts are in cents. */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as api from '@actual-app/api';

export const BUDGET = 'E2E budget';
export const ACTUAL_PASSWORD = 'e2e-actual-password';
/** In the bank notes, must never leave Actual. */
export const CARD = 'X0000';

export type Operation =
  | { type: 'split'; date: string; name: string; amount: number; share: number }
  | { type: 'cheque'; date: string; note?: string; amount: number; share: number }
  | { type: 'transfer'; date: string; note: string; amount: number }
  | { type: 'typed'; date: string; name: string; amount: number }
  | { type: 'rule'; contains: string };

export interface State {
  readonly bankBalance: number;
  readonly lines: readonly {
    readonly name: string | undefined;
    readonly note: string | undefined;
    readonly amount: number;
    readonly category: string | undefined;
    readonly link: string | undefined;
  }[];
  /** Notes of the bank operations, which nothing may change. */
  readonly bankNotes: readonly (string | null | undefined)[];
}

/** Amount of each line of the Tricount account, by link. */
export function linksOf({ lines }: State): Map<string | undefined, number> {
  return new Map(lines.map(({ link, amount }) => [link, amount]));
}

type Internals = Awaited<ReturnType<typeof api.init>>;

async function withServer<T>(
  serverURL: string,
  work: (internals: Internals) => Promise<T>,
): Promise<T> {
  const dataDir = await mkdtemp(join(tmpdir(), 'actual-e2e-'));
  try {
    const options = { dataDir, serverURL, password: ACTUAL_PASSWORD, verbose: false };
    return await work(await api.init(options));
  } finally {
    await api.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
}

function found<T>(item: T | undefined): T {
  if (item === undefined) {
    throw new Error('Not in the budget');
  }
  return item;
}

async function accountIds(): Promise<{ bank: string; tricount: string }> {
  const accounts = await api.getAccounts();
  const idOf = (name: string) => found(accounts.find((account) => account.name === name)).id;
  return { bank: idOf('Bank'), tricount: idOf('Tricount') };
}

export async function seed(url: string, operations: readonly Operation[]): Promise<void> {
  await withServer(url, async (internals) => {
    await api.runImport(BUDGET, async () => {
      await api.createAccount({ name: 'Bank' }, 0);
      await api.createAccount({ name: 'Tricount' }, 0);
      const group = await api.createCategoryGroup({ name: 'Daily life' });
      await api.createCategory({ name: 'Food', group_id: group });
    });
    const { bank, tricount } = await accountIds();
    const category = found((await api.getCategories()).find(({ name }) => name === 'Food')).id;
    const payees = await api.getPayees();
    const toTricount = found(payees.find((payee) => payee.transfer_acct === tricount)).id;
    for (const operation of operations) {
      // The order matters: a rule only runs on what comes after it.
      await add(operation, { bank, tricount, category, toTricount });
    }
    await noteTransfersAsTheBank(internals, bank);
    await api.sync();
  });
}

async function openBudget(): Promise<void> {
  const budget = (await api.getBudgets()).find(({ name }) => name === BUDGET);
  await api.downloadBudget(found(budget?.groupId));
}

/** End-to-end encryption, as turned on in the settings of Actual. */
export async function encrypt(url: string, password: string): Promise<void> {
  await withServer(url, async ({ send }) => {
    await openBudget();
    await send('key-make', { password });
  });
}

/** A bank import can give each side of a transfer its own note. */
async function noteTransfersAsTheBank({ send }: Internals, bank: string): Promise<void> {
  const operations = await api.getTransactions(bank, '2026-01-01', '2026-12-31');
  const updated = operations
    .filter((operation) => typeof operation.transfer_id === 'string')
    .map(({ id, notes }) => ({ id, notes: `BANK ${notes}` }));
  await send('transactions-batch-update', { updated, runTransfers: false });
}

interface Ids {
  readonly bank: string;
  readonly tricount: string;
  readonly category: string;
  readonly toTricount: string;
}

async function add(operation: Operation, { bank, tricount, category, toTricount }: Ids) {
  switch (operation.type) {
    case 'split': {
      const { date, name, amount, share } = operation;
      // My share has its category, the rest is a transfer to the Tricount account.
      const subtransactions = [
        { amount: amount + share, category },
        { amount: -share, payee: toTricount },
      ];
      const notes = `CARD PAYMENT ${CARD} ${name.toUpperCase()}`;
      await api.addTransactions(
        bank,
        [{ date, amount, payee_name: name, notes, subtransactions }],
        { runTransfers: true },
      );
      break;
    }
    case 'cheque': {
      // No payee: only the part that feeds the Tricount account can say what it was for.
      const { date, note, amount, share } = operation;
      const subtransactions = [
        { amount: amount + share, category, notes: 'My own part' },
        { amount: -share, payee: toTricount, ...(note === undefined ? {} : { notes: note }) },
      ];
      const notes = `CHEQUE ${CARD}`;
      await api.addTransactions(bank, [{ date, amount, notes, subtransactions }], {
        runTransfers: true,
      });
      break;
    }
    case 'transfer': {
      const { date, note: notes, amount } = operation;
      const transactions = [{ date, amount, payee: toTricount, notes }];
      await api.addTransactions(bank, transactions, { runTransfers: true });
      break;
    }
    case 'typed': {
      const { date, name, amount } = operation;
      await api.addTransactions(tricount, [{ date, amount, payee_name: name, category }]);
      break;
    }
    case 'rule': {
      await api.createRule({
        stage: null,
        conditionsOp: 'and',
        conditions: [{ field: 'notes', op: 'contains', value: operation.contains }],
        actions: [{ op: 'set', field: 'category', value: category }],
      });
      break;
    }
  }
}

export async function read(url: string): Promise<State> {
  return withServer(url, async () => {
    await openBudget();
    const { bank, tricount } = await accountIds();
    const payees = new Map((await api.getPayees()).map(({ id, name }) => [id, name]));
    const categories = new Map((await api.getCategories()).map(({ id, name }) => [id, name]));
    const lines = await api.getTransactions(tricount, '2026-01-01', '2026-12-31');
    const operations = await api.getTransactions(bank, '2026-01-01', '2026-12-31');
    return {
      bankBalance: await api.getAccountBalance(bank),
      bankNotes: operations.map(({ notes }) => notes),
      lines: lines.map(({ amount, payee, notes, category, imported_id: link }) => ({
        name: payees.get(payee ?? ''),
        note: notes ?? undefined,
        amount,
        category: categories.get(category ?? ''),
        link: link ?? undefined,
      })),
    };
  });
}
