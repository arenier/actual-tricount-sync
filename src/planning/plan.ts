/** What to write on each side, what waits for the user, and what the user decided. */

import { createHash } from 'node:crypto';

import type { Cents, Day, Entry, Kind, Line, Operation, Pair } from './operations.ts';

/** Changing it would duplicate the creations interrupted halfway. */
const NAMESPACE = '3b0c2b9e-6d1f-4c0a-9a55-6f2f0f6b7c11';

/** Answer to a `Pending`; the "@" keeps it apart from the name of a member. */
export const ADVANCE = '@advance';

/** Names a creation that has no payee to be named after (`purpose.<value>` in i18n/). */
export const PURPOSES = ['untitled', 'advance', 'reimbursement'] as const;
export type Purpose = (typeof PURPOSES)[number];

/** An operation to create in Tricount. */
export interface Creation {
  readonly line: Line;
  readonly purpose: Purpose;
  readonly kind: Kind;
  readonly total: Cents;
  readonly payer: string;
  readonly payee: string | null;
  /** By member name. */
  readonly shares: ReadonlyMap<string, Cents>;
}

/** Why an operation waits for the user (`reason.<code>` in i18n/). */
export type Reason =
  | {
      readonly code:
        | 'bank_operation_missing'
        | 'deleted_in_actual'
        | 'deleted_in_tricount'
        | 'not_in_tricount'
        | 'reimbursed_by_whom'
        | 'reimbursement_or_advance'
        | 'several_shares'
        | 'split_mismatch';
    }
  | { readonly code: 'amount_differs'; readonly amount: Cents }
  | {
      readonly code: 'same_total_other_share';
      readonly label: string;
      readonly day: Day;
      readonly amount: Cents;
    }
  | { readonly code: 'unknown_answer'; readonly answer: string };

/** A case the plan refuses to settle by itself. */
export interface Pending {
  readonly subject: Operation;
  readonly reason: Reason;
  /** Accepted answers: names of members, or `ADVANCE`. */
  readonly options: readonly string[];
}

/** What the user changed in the proposed plan. */
export interface Decisions {
  /** From the ref of a line to an option of its `Pending`. */
  readonly answers: ReadonlyMap<string, string>;
  /** From the id of a line to the id of an entry, to link whatever they hold. */
  readonly pairs: ReadonlyMap<string, string>;
  /** Couples never to link, as `coupleKey`. */
  readonly separated: ReadonlySet<string>;
}

export const NO_DECISIONS: Decisions = {
  answers: new Map(),
  pairs: new Map(),
  separated: new Set(),
};

export interface Plan {
  readonly links: readonly Pair[];
  readonly tricountCreations: readonly Creation[];
  readonly actualCreations: readonly Entry[];
  readonly corrections: readonly Pair[];
  readonly deletions: readonly Line[];
  readonly pending: readonly Pending[];
  readonly unmatchedLines: readonly Line[];
  readonly unmatchedEntries: readonly Entry[];
  /** What Actual counts more than Tricount before the start date: this plan leaves it as it is. */
  readonly olderGap: Cents;
}

export function isEmpty(plan: Plan): boolean {
  return (
    plan.links.length === 0 &&
    plan.tricountCreations.length === 0 &&
    plan.actualCreations.length === 0 &&
    plan.corrections.length === 0 &&
    plan.deletions.length === 0
  );
}

/** Corrections that do not merely follow from a link. */
export function standaloneCorrections(plan: Plan): Pair[] {
  const linked = new Set(plan.links.map(({ line }) => line.id));
  return plan.corrections.filter(({ line }) => !linked.has(line.id));
}

// Keys carry the amounts: when one changes between display and confirmation, the confirmed key no
// longer exists in the new plan and the action is not run.
export function linkKey({ line, entry }: Pair): string {
  return `link|${line.id}|${entry.id}|${line.amount}|${entry.amount}`;
}

export function tricountCreationKey(creation: Creation): string {
  const shares = [...creation.shares].map(([name, share]) => `${name}=${share}`);
  return [
    'tricount',
    creation.line.id,
    creation.kind,
    creation.total,
    creation.payer,
    ...shares,
  ].join('|');
}

export function actualCreationKey(entry: Entry): string {
  return `actual|${entry.id}|${entry.amount}`;
}

export function correctionKey({ line, entry }: Pair): string {
  return `correct|${line.id}|${line.amount}|${entry.amount}`;
}

export function deletionKey(line: Line): string {
  return `delete|${line.id}|${line.amount}`;
}

export function keysOf(plan: Plan): Set<string> {
  return new Set([
    ...plan.links.map((pair) => linkKey(pair)),
    ...plan.tricountCreations.map((creation) => tricountCreationKey(creation)),
    ...plan.actualCreations.map((entry) => actualCreationKey(entry)),
    ...standaloneCorrections(plan).map((pair) => correctionKey(pair)),
    ...plan.deletions.map((line) => deletionKey(line)),
  ]);
}

/** Keeps the confirmed actions. A correction follows the link it comes from. */
export function keepOnly(plan: Plan, keys: ReadonlySet<string>): Plan {
  const links = plan.links.filter((pair) => keys.has(linkKey(pair)));
  const kept = new Set(links.map(({ line }) => line.id));
  return {
    links,
    tricountCreations: plan.tricountCreations.filter((c) => keys.has(tricountCreationKey(c))),
    actualCreations: plan.actualCreations.filter((entry) => keys.has(actualCreationKey(entry))),
    corrections: [
      ...plan.corrections.filter(({ line }) => kept.has(line.id)),
      ...standaloneCorrections(plan).filter((pair) => keys.has(correctionKey(pair))),
    ],
    deletions: plan.deletions.filter((line) => keys.has(deletionKey(line))),
    pending: [],
    unmatchedLines: [],
    unmatchedEntries: [],
    olderGap: plan.olderGap,
  };
}

/** A UUID v5 of the Actual line: running again after an interruption creates no duplicate. */
export function creationId(line: Line): string {
  const digest = createHash('sha1')
    .update(Buffer.from(NAMESPACE.replaceAll('-', ''), 'hex'))
    .update(line.id)
    .digest();
  digest.writeUInt8((digest.readUInt8(6) % 0x10) + 0x50, 6);
  digest.writeUInt8((digest.readUInt8(8) % 0x40) + 0x80, 8);
  const hex = digest.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}
