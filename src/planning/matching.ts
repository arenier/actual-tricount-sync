/** Tells which operations are the same on both sides, and which merely look alike. */

import { daysBetween, goesThroughMyBank } from './operations.ts';
import type { Cents, Entry, Line, Operation, Pair } from './operations.ts';

/** Days tolerated between the bank date and the date typed in Tricount. */
export const MATCH_WINDOW = 7;
/** Beyond `MATCH_WINDOW`, a lookalike is pointed out but never linked. */
const LOOKALIKE_WINDOW = 60;

/** Identifies a couple the user separated. */
export function coupleKey(lineId: string, entryId: string): string {
  return `${lineId}|${entryId}`;
}

/** Pairs one to one: operations of the same nature first, then the closest in time. */
export function match(
  lines: readonly Line[],
  entries: readonly Entry[],
  tolerance: Cents,
  separated: ReadonlySet<string>,
): Pair[] {
  const candidates = lines
    .flatMap((line) =>
      entries.map((entry) => ({
        line,
        entry,
        days: daysBetween(line.day, entry.day),
        natureGap: Number(line.isTransfer !== goesThroughMyBank(entry)),
        key: coupleKey(line.id, entry.id),
      })),
    )
    .filter(
      ({ line, entry, days, key }) =>
        Math.abs(line.amount - entry.amount) <= tolerance &&
        days <= MATCH_WINDOW &&
        !separated.has(key),
    )
    .toSorted((a, b) => a.natureGap - b.natureGap || a.days - b.days || (a.key < b.key ? -1 : 1));
  const taken = new Set<string>();
  const pairs: Pair[] = [];
  for (const { line, entry } of candidates) {
    if (!taken.has(line.id) && !taken.has(entry.id)) {
      taken.add(line.id).add(entry.id);
      pairs.push({ line, entry });
    }
  }
  return pairs;
}

function wordsOf(text: string): Set<string> {
  const ascii = text
    .normalize('NFKD')
    .replaceAll(/\P{ASCII}/gu, '')
    .toLowerCase();
  return new Set(ascii.match(/[a-z0-9]{3,}/gu));
}

/** True when the names share no word; a bare transfer has no name to compare. */
export function haveUnrelatedNames({ line, entry }: Pair): boolean {
  const lineWords = wordsOf(line.payee ?? '');
  const entryWords = wordsOf(entry.label);
  return lineWords.size > 0 && entryWords.size > 0 && lineWords.isDisjointFrom(entryWords);
}

/** Unmatched operations of the other side, the most similar first. */
export function candidatesFor(operation: Operation, others: readonly Operation[]): Operation[] {
  const amountGap = (other: Operation) => Math.abs(operation.amount - other.amount);
  const dayGap = (other: Operation) => daysBetween(operation.day, other.day);
  return others
    .filter(
      (other) => dayGap(other) <= LOOKALIKE_WINDOW && operation.amount > 0 === other.amount > 0,
    )
    .toSorted((a, b) => amountGap(a) - amountGap(b) || dayGap(a) - dayGap(b));
}

/** A probable duplicate: same amount at a distant date, or a close amount at a close date. */
export function findLookalike(
  operation: Operation,
  others: readonly Operation[],
): Operation | undefined {
  return candidatesFor(operation, others).find((other) => {
    const gap = Math.abs(operation.amount - other.amount);
    const isClose = daysBetween(operation.day, other.day) <= MATCH_WINDOW;
    return gap <= 1 || (isClose && gap * 5 <= Math.abs(operation.amount));
  });
}
