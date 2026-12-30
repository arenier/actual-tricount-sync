/** Creations that probably repeat an operation of the other side: only the user can tell. */

import { coupleKey, findLookalike } from './matching.ts';
import type { Operation } from './operations.ts';
import { actualCreationKey, tricountCreationKey } from './plan.ts';
import type { Decisions, Plan } from './plan.ts';

export interface Doubt {
  readonly operation: Operation;
  readonly lookalike: Operation;
}

/** By key of creation. */
export type Doubts = ReadonlyMap<string, Doubt>;

export function doubtsOf(plan: Plan, { separated }: Decisions): Doubts {
  const doubts = new Map<string, Doubt>();
  const examine = (key: string, operation: Operation, others: readonly Operation[]) => {
    const lookalike = findLookalike(
      operation,
      others.filter(
        (other) =>
          !separated.has(coupleKey(operation.id, other.id)) &&
          !separated.has(coupleKey(other.id, operation.id)),
      ),
    );
    if (lookalike !== undefined) {
      doubts.set(key, { operation, lookalike });
    }
  };
  for (const creation of plan.tricountCreations) {
    examine(tricountCreationKey(creation), creation.line, plan.unmatchedEntries);
  }
  for (const entry of plan.actualCreations) {
    examine(actualCreationKey(entry), entry, plan.unmatchedLines);
  }
  return doubts;
}

/** What can be done without a review. */
export function withoutDoubts(plan: Plan, doubts: Doubts): Plan {
  return {
    ...plan,
    tricountCreations: plan.tricountCreations.filter((c) => !doubts.has(tricountCreationKey(c))),
    actualCreations: plan.actualCreations.filter((entry) => !doubts.has(actualCreationKey(entry))),
  };
}
