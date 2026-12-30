/** A whole sync: read both sides, plan, write. Shared by the web page and the command line. */

import { withAccount } from '../adapters/actual/budget.ts';
import type { ActualSettings } from '../adapters/actual/budget.ts';
import type { ActualAccount } from '../adapters/actual/account.ts';
import { TricountApi } from '../adapters/tricount/api.ts';
import type { Registry } from '../adapters/tricount/api.ts';
import { findMember, membersOf, toEntries, toNewEntry } from '../adapters/tricount/entries.ts';
import type { Anomaly } from '../adapters/tricount/entries.ts';
import type { Translator } from '../i18n/translator.ts';
import type { Cents, Day } from '../planning/operations.ts';
import { isEmpty, keepOnly } from '../planning/plan.ts';
import type { Decisions, Plan } from '../planning/plan.ts';
import { doubtsOf, withoutDoubts } from '../planning/doubts.ts';
import { makePlan } from '../planning/planner.ts';
import type { Situation } from '../planning/planner.ts';
import type { Settings } from '../settings/settings.ts';
import { SyncError } from './sync-error.ts';

/**
 * Milliseconds during which adjusting the plan reuses what was read: Tricount quickly blocks
 * repeated requests (429), and the page then answers at once. Applying always reads again.
 */
const SNAPSHOT_LIFETIME = 300_000;

/** What was read on both sides. */
export interface Snapshot extends Situation {
  readonly title: string;
  readonly anomalies: readonly Anomaly[];
  readonly actualBalance: Cents;
  readonly tricountBalance: Cents;
}

export interface Confirmation {
  readonly since: Day;
  readonly decisions: Decisions;
  readonly translator: Translator;
  /** Limits the plan to these actions; without it, everything but the doubts is done. */
  readonly keys?: ReadonlySet<string>;
}

/** What the page and the command line need: the seam where the tests put a double. */
export interface Synchronization {
  read(options?: { reuse?: boolean }): Promise<Snapshot>;
  apply(confirmation: Confirmation): Promise<Plan>;
}

export class Synchronizer implements Synchronization {
  readonly #settings: Settings;
  readonly #actual: ActualSettings;
  readonly #tricount: TricountApi;
  #last: { snapshot: Snapshot; readAt: number } | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(settings: Settings, tricountUrl?: string) {
    this.#settings = settings;
    this.#actual = {
      url: settings.actualUrl,
      password: settings.actualPassword,
      budget: settings.actualBudget,
      account: settings.actualAccount,
      encryptionPassword: settings.actualEncryptionPassword,
    };
    this.#tricount = new TricountApi({
      token: settings.tricountToken,
      stateDir: settings.stateDir,
      userAgent: settings.tricountUserAgent,
      baseUrl: tricountUrl,
    });
  }

  async read({ reuse = false } = {}): Promise<Snapshot> {
    return this.#exclusively(async () => {
      if (reuse && this.#last && performance.now() - this.#last.readAt < SNAPSHOT_LIFETIME) {
        return this.#last.snapshot;
      }
      const { snapshot } = await withAccount(this.#actual, async (account) =>
        this.#readBoth(account),
      );
      this.#last = { snapshot, readAt: performance.now() };
      return snapshot;
    });
  }

  /** Reads everything again, then runs the plan. Tricount goes first: see `creationId`. */
  async apply({ since, decisions, translator, keys }: Confirmation): Promise<Plan> {
    return this.#exclusively(async () =>
      withAccount(this.#actual, async (account) => {
        const { snapshot, registry } = await this.#readBoth(account);
        const everything = makePlan(snapshot, since, decisions);
        const plan =
          keys === undefined
            ? withoutDoubts(everything, doubtsOf(everything, decisions))
            : keepOnly(everything, keys);
        this.#last = undefined;
        if (plan.tricountCreations.length > 0) {
          const entries = plan.tricountCreations.map((creation) =>
            toNewEntry(creation, translator.creation(creation), registry),
          );
          await this.#tricount.create(registry, entries);
        }
        if (!isEmpty(plan)) {
          await account.apply(plan, ({ label, total, payer }) =>
            [
              label,
              translator.text('actual_note', {
                title: snapshot.title,
                total: translator.money(total),
                payer,
              }),
            ]
              .filter((part) => part !== '')
              .join(' — '),
          );
        }
        await this.#readAfterWriting(account, plan, registry);
        return plan;
      }),
    );
  }

  /** While the budget is still open: showing what is left then takes no second wait. */
  async #readAfterWriting(account: ActualAccount, plan: Plan, before: Registry): Promise<void> {
    try {
      const registry = plan.tricountCreations.length > 0 ? await this.#tricount.read() : before;
      const { snapshot } = await this.#readBoth(account, registry);
      this.#last = { snapshot, readAt: performance.now() };
    } catch {
      // Everything is written: a failure here must not say otherwise. The next reading tells it.
    }
  }

  async #readBoth(
    account: ActualAccount,
    known?: Registry,
  ): Promise<{ snapshot: Snapshot; registry: Registry }> {
    const { currency, tricountMember, timeZone } = this.#settings;
    const registry = known ?? (await this.#tricount.read());
    if (registry.currency !== currency) {
      throw new SyncError('currency', { found: registry.currency, expected: currency });
    }
    const members = membersOf(registry);
    const me = findMember(members, tricountMember);
    const others = members.filter(({ uuid }) => uuid !== me.uuid).map(({ name }) => name);
    if (others.length === 0 || new Set(others.map((n) => n.toLowerCase())).size < others.length) {
      throw new SyncError('members');
    }
    const { entries, anomalies } = toEntries(registry, me, timeZone);
    const { lines, deletedLinks, balance } = await account.read();
    if (entries.length === 0 && lines.some(({ link }) => link !== null)) {
      // An empty answer would delete every linked line.
      throw new SyncError('tricount_empty');
    }
    const snapshot = {
      title: registry.title,
      me: me.name,
      others,
      entries,
      anomalies,
      lines,
      deletedLinks,
      actualBalance: balance,
      tricountBalance: entries.reduce((sum, { amount }) => sum + amount, 0),
    };
    return { snapshot, registry };
  }

  /** Two confirmations at once could create the same operation twice. */
  async #exclusively<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => null);
    return result;
  }
}
