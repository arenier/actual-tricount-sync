/** What is read on each side: an `Entry` is in Tricount, a `Line` is in Actual. */

/** Amounts are integers, in cents. */
export type Cents = number;

/** A calendar day, `YYYY-MM-DD`: two days compare as text. */
export type Day = string;

export const KINDS = ['expense', 'income', 'reimbursement'] as const;
export type Kind = (typeof KINDS)[number];

/** A Tricount operation, seen by me. */
export interface Entry {
  readonly side: 'tricount';
  readonly id: string;
  readonly day: Day;
  readonly label: string;
  readonly kind: Kind;
  /** Always positive. */
  readonly total: Cents;
  readonly payer: string;
  readonly paidByMe: boolean;
  /** Effect on my balance; positive when I am owed more. */
  readonly amount: Cents;
}

/** A split bank operation, one part of which feeds the Tricount account. */
export interface Split {
  /** Signed, negative for an expense. */
  readonly total: Cents;
  readonly tricountParts: number;
}

/** A line of the Tricount account in Actual. */
export interface Line {
  readonly side: 'actual';
  readonly id: string;
  readonly day: Day;
  /** For local display: it may be a bank note, which must never reach Tricount. */
  readonly label: string;
  readonly amount: Cents;
  /** The only text shared with Tricount: the payee, or what the user typed in its place. */
  readonly title: string | null;
  /** Id of the linked `Entry`. */
  readonly link: string | null;
  readonly isTransfer: boolean;
  readonly split: Split | null;
  /** Reconciled, or split itself: not ours to change. */
  readonly isLocked: boolean;
}

export type Operation = Line | Entry;

export interface Pair {
  readonly line: Line;
  readonly entry: Entry;
}

/** Short name of a line, for the command line and the form. */
export function refOf(line: Line): string {
  return line.id.slice(0, 8);
}

/** My bank account moved, so the Actual line must come from a transfer. */
export function goesThroughMyBank(entry: Entry): boolean {
  return entry.paidByMe || entry.kind === 'reimbursement';
}

export function daysBetween(a: Day, b: Day): number {
  return Math.abs(Temporal.PlainDate.from(a).until(b).days);
}

export function daysBefore(day: Day, days: number): Day {
  return Temporal.PlainDate.from(day).subtract({ days }).toString();
}

/** What the lines count more than the entries, among those that precede this day. */
export function gapBefore(
  day: Day,
  lines: ReadonlyMap<string, Line>,
  entries: ReadonlyMap<string, Entry>,
): Cents {
  const totalOf = (operations: Iterable<Operation>) =>
    [...operations].reduce((sum, { day: d, amount }) => (d < day ? sum + amount : sum), 0);
  return totalOf(lines.values()) - totalOf(entries.values());
}
