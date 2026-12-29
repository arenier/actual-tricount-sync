/** Opens the budget through the official API of Actual, and closes it. */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as api from '@actual-app/api';

import { SyncError } from '../../sync/sync-error.ts';
import { ActualAccount } from './account.ts';

export interface ActualSettings {
  readonly url: string;
  readonly password: string;
  /** Name of the budget, or its sync ID. */
  readonly budget: string;
  readonly account: string;
  readonly encryptionPassword: string | undefined;
}

async function findBudget(wanted: string): Promise<string> {
  const budgets = (await api.getBudgets()).flatMap(({ name, groupId }) =>
    typeof groupId === 'string' ? [{ name, groupId }] : [],
  );
  const [found, ...more] = budgets.filter((b) => b.groupId === wanted || b.name === wanted);
  if (found === undefined) {
    const names = budgets.map((budget) => budget.name).join(', ');
    throw new SyncError('budget_not_found', { name: wanted, names });
  }
  if (more.length > 0) {
    throw new SyncError('budget_ambiguous', { name: wanted });
  }
  return found.groupId;
}

async function findAccount(name: string): Promise<string> {
  const found = (await api.getAccounts()).find((account) => account.name === name);
  if (found === undefined) {
    throw new SyncError('account_not_found', { name });
  }
  return found.id;
}

function toSyncError(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof SyncError) {
    return error;
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  switch (code) {
    case undefined: {
      return error;
    }
    case 'network-failure': {
      return new SyncError('actual_unreachable');
    }
    case 'invalid-password': {
      return new SyncError('actual_password');
    }
    case 'missing-key':
    case 'decrypt-failure': {
      return new SyncError('actual_encryption');
    }
    case 'out-of-sync-migrations': {
      return new SyncError('actual_newer');
    }
    default: {
      return new SyncError('actual_refused', { detail: code });
    }
  }
}

/**
 * Opens a fresh copy of the budget for the time of `work`. The API of Actual keeps its state in the
 * module: never call this twice at the same time.
 */
export async function withAccount<T>(
  settings: ActualSettings,
  work: (account: ActualAccount) => Promise<T>,
): Promise<T> {
  const dataDir = await mkdtemp(join(tmpdir(), 'actual-tricount-sync-'));
  try {
    const internals = await api.init({
      dataDir,
      serverURL: settings.url,
      password: settings.password,
      verbose: false,
    });
    const budget = await findBudget(settings.budget);
    await api.downloadBudget(
      budget,
      settings.encryptionPassword === undefined ? {} : { password: settings.encryptionPassword },
    );
    return await work(new ActualAccount(internals, await findAccount(settings.account)));
  } catch (error) {
    throw toSyncError(error);
  } finally {
    await api.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
}
