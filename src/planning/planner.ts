/**
 * Decides what to write on each side. No input or output here: everything is testable offline.
 *
 * Tricount is authoritative for shared expenses. From Actual, operations are created in Tricount
 * but never modified nor deleted there.
 */

import { coupleKey, match, MATCH_WINDOW } from './matching.ts';
import { daysBefore, daysBetween, gapBefore, goesThroughMyBank, refOf } from './operations.ts';
import type { Cents, Day, Entry, Line, Pair, Split } from './operations.ts';
import { ADVANCE, creationId } from './plan.ts';
import type { Creation, Decisions, Pending, Plan, Reason } from './plan.ts';

/** Equal shares to the cent; the first ones take the remaining cents. */
function splitEvenly(amount: Cents, names: readonly string[]): [string, Cents][] {
  const base = Math.floor(amount / names.length);
  const rest = amount % names.length;
  return names.map((name, index) => [name, base + (index < rest ? 1 : 0)]);
}

function wait(subject: Line | Entry, reason: Reason, options: readonly string[] = []): Pending {
  return { subject, reason, options };
}

function fromSplit(
  line: Line,
  split: Split,
  me: string,
  others: readonly string[],
): Creation | Pending {
  const amount = Math.abs(line.amount);
  const total = Math.abs(split.total);
  const isExpense = line.amount > 0;
  if (split.tricountParts > 1) {
    return wait(line, { code: 'several_shares' });
  }
  if (split.total < 0 !== isExpense || total < amount) {
    return wait(line, { code: 'split_mismatch' });
  }
  const shares: [string, Cents][] = [[me, total - amount], ...splitEvenly(amount, others)];
  return {
    line,
    purpose: 'untitled',
    kind: isExpense ? 'expense' : 'income',
    total,
    payer: me,
    payee: line.payee,
    shares: new Map(shares.filter(([, share]) => share !== 0)),
  };
}

function fromTransfer(
  line: Line,
  me: string,
  others: readonly string[],
  givenAnswer: string | undefined,
): Creation | Pending {
  const total = Math.abs(line.amount);
  // From my bank to the Tricount account.
  const isSent = line.amount > 0;
  const [onlyOther, ...moreOthers] = others;
  const answer = givenAnswer ?? (!isSent && moreOthers.length === 0 ? onlyOther : undefined);
  if (answer === undefined) {
    return isSent
      ? wait(line, { code: 'reimbursement_or_advance' }, [...others, ADVANCE])
      : wait(line, { code: 'reimbursed_by_whom' }, others);
  }
  if (isSent && answer === ADVANCE) {
    const shares = new Map(splitEvenly(total, others).filter(([, share]) => share !== 0));
    return { line, purpose: 'advance', kind: 'expense', total, payer: me, payee: null, shares };
  }
  const other = others.find((name) => name.toLowerCase() === answer.toLowerCase());
  if (other === undefined) {
    return wait(line, { code: 'unknown_answer', answer }, others);
  }
  const [payer, receiver] = isSent ? [me, other] : [other, me];
  const shares = new Map([[receiver, total]]);
  return {
    line,
    purpose: 'reimbursement',
    kind: 'reimbursement',
    total,
    payer,
    payee: null,
    shares,
  };
}

/** Translates an Actual line into a Tricount operation, or says why it cannot. */
function toCreation(
  line: Line,
  me: string,
  others: readonly string[],
  answer: string | undefined,
): Creation | Pending {
  if (line.split !== null) {
    return fromSplit(line, line.split, me, others);
  }
  if (line.isTransfer) {
    return fromTransfer(line, me, others, answer);
  }
  return wait(line, { code: 'not_in_tricount' });
}

function findSameTotal(
  creation: Creation,
  entries: Iterable<Entry>,
  separated: ReadonlySet<string>,
): Entry | undefined {
  return [...entries].find(
    (entry) =>
      entry.payer === creation.payer &&
      entry.kind === creation.kind &&
      entry.total === creation.total &&
      daysBetween(entry.day, creation.line.day) <= MATCH_WINDOW &&
      !separated.has(coupleKey(creation.line.id, entry.id)),
  );
}

function byDay(a: Line | Entry, b: Line | Entry): number {
  return a.day.localeCompare(b.day);
}

export interface Situation {
  readonly entries: readonly Entry[];
  readonly lines: readonly Line[];
  /** Ids of the entries whose line was deleted in Actual. */
  readonly deletedLinks: ReadonlySet<string>;
  readonly me: string;
  readonly others: readonly string[];
}

export function makePlan(situation: Situation, since: Day, decisions: Decisions): Plan {
  return new Planner(situation, since, decisions).run();
}

/** One plan being made: each step takes operations out of the free ones. */
class Planner {
  readonly #situation: Situation;
  readonly #since: Day;
  readonly #decisions: Decisions;

  readonly #freeEntries: Map<string, Entry>;
  readonly #freeLines = new Map<string, Line>();
  readonly #links: Pair[] = [];
  readonly #corrections: Pair[] = [];
  readonly #deletions: Line[] = [];
  readonly #pending: Pending[] = [];
  #olderGap: Cents = 0;

  constructor(situation: Situation, since: Day, decisions: Decisions) {
    this.#situation = situation;
    this.#since = since;
    this.#decisions = decisions;
    this.#freeEntries = new Map(situation.entries.map((entry) => [entry.id, entry]));
  }

  run(): Plan {
    this.#followLinks();
    this.#linkByHand();
    this.#forgetWhatIsTooOld();
    this.#linkIdentical();
    const unmatchedLines = [...this.#freeLines.values()].toSorted(byDay);
    const unmatchedEntries = [...this.#freeEntries.values()].toSorted(byDay);
    this.#olderGap += gapBefore(this.#since, this.#freeLines, this.#freeEntries);
    const tricountCreations = this.#createInTricount(unmatchedLines);
    const actualCreations = this.#createInActual();
    return {
      links: this.#links.toSorted((a, b) => byDay(a.line, b.line)),
      tricountCreations,
      actualCreations,
      corrections: this.#corrections,
      deletions: this.#deletions,
      pending: this.#pending,
      unmatchedLines,
      unmatchedEntries,
      olderGap: this.#olderGap,
    };
  }

  #followLinks(): void {
    const byId = new Map(this.#freeEntries);
    for (const line of this.#situation.lines) {
      const known = byId.get(line.link ?? creationId(line));
      if (known !== undefined) {
        const pair = { line, entry: known };
        if (line.link === null) {
          // Created in Tricount just before an interruption.
          this.#link(pair);
        } else {
          this.#compare(pair);
        }
      } else if (line.link === null) {
        this.#freeLines.set(line.id, line);
      } else if (line.isTransfer || line.isLocked) {
        this.#pending.push(wait(line, { code: 'deleted_in_tricount' }));
      } else {
        this.#deletions.push(line);
      }
    }
  }

  #linkByHand(): void {
    for (const [lineId, entryId] of this.#decisions.pairs) {
      const line = this.#freeLines.get(lineId);
      const entry = this.#freeEntries.get(entryId);
      if (line !== undefined && entry !== undefined) {
        this.#link({ line, entry });
      }
    }
  }

  /** The margin lets a pair be linked across the start date. */
  #forgetWhatIsTooOld(): void {
    const earliest = daysBefore(this.#since, MATCH_WINDOW);
    this.#olderGap += gapBefore(earliest, this.#freeLines, this.#freeEntries);
    for (const line of this.#freeLines.values()) {
      if (line.day < earliest) {
        this.#freeLines.delete(line.id);
      }
    }
    for (const entry of this.#freeEntries.values()) {
      if (entry.day < earliest || entry.amount === 0) {
        this.#freeEntries.delete(entry.id);
      }
    }
  }

  /** The second pass tolerates a cent: the rounding of an odd split. */
  #linkIdentical(): void {
    for (const tolerance of [0, 1]) {
      const lines = [...this.#freeLines.values()];
      const entries = [...this.#freeEntries.values()];
      for (const pair of match(lines, entries, tolerance, this.#decisions.separated)) {
        this.#link(pair);
      }
    }
  }

  #createInTricount(unmatchedLines: readonly Line[]): Creation[] {
    const { me, others } = this.#situation;
    const { answers, separated } = this.#decisions;
    const creations: Creation[] = [];
    for (const line of unmatchedLines.filter(({ day }) => day >= this.#since)) {
      const operation = toCreation(line, me, others, answers.get(refOf(line)));
      if ('reason' in operation) {
        this.#pending.push(operation);
        continue;
      }
      const twin = findSameTotal(operation, this.#freeEntries.values(), separated);
      if (twin === undefined) {
        creations.push(operation);
      } else {
        this.#freeEntries.delete(twin.id);
        const { label, day, amount } = twin;
        this.#pending.push(wait(line, { code: 'same_total_other_share', label, day, amount }));
      }
    }
    return creations;
  }

  #createInActual(): Entry[] {
    const creations: Entry[] = [];
    const entries = [...this.#freeEntries.values()].filter(({ day }) => day >= this.#since);
    for (const entry of entries.toSorted(byDay)) {
      if (this.#situation.deletedLinks.has(entry.id)) {
        this.#pending.push(wait(entry, { code: 'deleted_in_actual' }));
      } else if (goesThroughMyBank(entry)) {
        this.#pending.push(wait(entry, { code: 'bank_operation_missing' }));
      } else {
        creations.push(entry);
      }
    }
    return creations;
  }

  #link(pair: Pair): void {
    this.#links.push(pair);
    this.#compare(pair);
  }

  #compare(pair: Pair): void {
    const { line, entry } = pair;
    this.#freeEntries.delete(entry.id);
    this.#freeLines.delete(line.id);
    if (line.amount === entry.amount) {
      return;
    }
    if (!line.isTransfer && !line.isLocked) {
      this.#corrections.push(pair);
    } else if (Math.abs(line.amount - entry.amount) > 1) {
      this.#pending.push(wait(line, { code: 'amount_differs', amount: entry.amount }));
    }
  }
}
