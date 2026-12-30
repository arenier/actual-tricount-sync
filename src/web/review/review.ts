/** Between the plan and the page: the form into decisions, the plan into rows. */

import type { Translator } from '../../i18n/translator.ts';
import { doubtsOf } from '../../planning/doubts.ts';
import { candidatesFor, coupleKey, haveUnrelatedNames } from '../../planning/matching.ts';
import type { Entry, Line, Operation, Pair } from '../../planning/operations.ts';
import {
  actualCreationKey,
  correctionKey,
  deletionKey,
  linkKey,
  standaloneCorrections,
  tricountCreationKey,
} from '../../planning/plan.ts';
import type { Creation, Decisions, Pending, Plan } from '../../planning/plan.ts';

const MAX_CANDIDATES = 15;

/** Groups of boxes, each with its counter. */
export const GROUPS = ['links', 'to_tricount', 'to_actual', 'updates'] as const;
export type Group = (typeof GROUPS)[number];

/** The box of an action. */
export interface Box {
  readonly key: string;
  readonly isTicked: boolean;
  /** An unticked box must survive the next adjustment; one unticked out of caution follows the doubt. */
  readonly isRemembered: boolean;
}

export interface LinkRow extends Pair {
  readonly box: Box;
  readonly hasUnrelatedNames: boolean;
}

/** On a row that the user linked by hand: it stays where it was instead of joining its pair. */
export interface HandLink extends Pair {
  readonly other: Operation;
  /** On one row of the pair only: the other one is set aside. */
  readonly box: Box | undefined;
}

interface CreationRow {
  readonly box: Box;
  readonly lookalike: Operation | undefined;
  readonly link: HandLink | undefined;
  readonly candidates: readonly Operation[];
}
export type TricountCreationRow = CreationRow & { readonly creation: Creation };
export type ActualCreationRow = CreationRow & { readonly entry: Entry };

export interface UpdateRow {
  readonly box: Box;
  readonly line: Line;
  /** Missing for a deletion. */
  readonly entry?: Entry;
}

export interface PendingRow extends Pending {
  readonly link: HandLink | undefined;
  readonly candidates: readonly Operation[];
}

/** The plan, ready for the page. */
export interface Review {
  readonly identical: readonly LinkRow[];
  readonly toTricount: readonly TricountCreationRow[];
  readonly toActual: readonly ActualCreationRow[];
  readonly updates: readonly UpdateRow[];
  readonly pending: readonly PendingRow[];
}

/** Decisions travel in the form: nothing is kept on the server between two requests. */
export function readDecisions(form: URLSearchParams): Decisions {
  const answers = new Map<string, string>();
  const pairs = new Map<string, string>();
  const separated = new Set(form.getAll('separated'));
  for (const [name, value] of form) {
    const [kind, key] = name.split(':');
    if (key === undefined || value === '') {
      continue;
    }
    if (kind === 'answer') {
      answers.set(key, value);
    } else if (kind === 'pair') {
      // From an Actual line to a Tricount entry.
      pairs.set(key, value);
    } else if (kind === 'pair_entry') {
      pairs.set(value, key);
    }
  }
  pairs.delete(form.get('unlink') ?? '');
  const separate = form.get('separate');
  if (separate !== null) {
    separated.add(separate);
    pairs.delete(separate.split('|')[0] ?? '');
  }
  // Linking again what was separated: the last choice wins.
  for (const [lineId, entryId] of pairs) {
    separated.delete(coupleKey(lineId, entryId));
  }
  return { answers, pairs, separated };
}

export interface FormState {
  /** Keys of the boxes the page already showed. */
  readonly shown: ReadonlySet<string>;
  readonly ticked: ReadonlySet<string>;
}

/**
 * The links made by hand, by the id of each row they keep in place. `before` is the plan without
 * them: it tells where these rows were.
 */
function handLinks(plan: Plan, before: Plan, form: FormState): Map<string, HandLink> {
  const waiting = new Set(before.pending.map(({ subject }) => subject.id));
  const shown = new Set([
    ...waiting,
    ...before.tricountCreations.map(({ line }) => line.id),
    ...before.actualCreations.map(({ id }) => id),
  ]);
  const links = new Map<string, HandLink>();
  for (const { line, entry } of plan.links) {
    const rows = [entry, line].filter(({ id }) => shown.has(id));
    const holder = rows.find(({ id }) => waiting.has(id)) ?? rows[0];
    for (const row of rows) {
      const box = row === holder ? toBox(linkKey({ line, entry }), form) : undefined;
      links.set(row.id, { line, entry, box, other: row === line ? entry : line });
    }
  }
  return links;
}

/** The rows of `current`, plus the linked ones where they were in `before`. */
function keepInPlace<T>(
  current: readonly T[],
  before: readonly T[],
  idOf: (item: T) => string,
  links: ReadonlyMap<string, HandLink>,
): T[] {
  const left = new Map(current.map((item) => [idOf(item), item]));
  const kept = before.flatMap((item) => {
    const found = links.has(idOf(item)) ? item : left.get(idOf(item));
    left.delete(idOf(item));
    return found ?? [];
  });
  return [...kept, ...left.values()];
}

function withLinkedRows(plan: Plan, before: Plan, links: ReadonlyMap<string, HandLink>): Plan {
  return {
    ...plan,
    tricountCreations: keepInPlace(
      plan.tricountCreations,
      before.tricountCreations,
      ({ line }) => line.id,
      links,
    ),
    actualCreations: keepInPlace(
      plan.actualCreations,
      before.actualCreations,
      ({ id }) => id,
      links,
    ),
    pending: keepInPlace(plan.pending, before.pending, ({ subject }) => subject.id, links),
  };
}

export function toReview(
  { plan, before }: { plan: Plan; before: Plan },
  decisions: Decisions,
  form: FormState,
): Review {
  const links = handLinks(plan, before, form);
  const shown = withLinkedRows(plan, before, links);
  const doubts = doubtsOf(plan, decisions);
  const toCreationRow = (
    key: string,
    operation: Operation,
    others: readonly Operation[],
  ): CreationRow => {
    const lookalike = doubts.get(key)?.lookalike;
    return {
      box: toBox(key, form, lookalike === undefined),
      lookalike,
      link: links.get(operation.id),
      candidates: candidatesFor(operation, others).slice(0, MAX_CANDIDATES),
    };
  };
  return {
    identical: plan.links
      .filter(({ line, entry }) => !links.has(line.id) && !links.has(entry.id))
      .map((pair) => toLinkRow(pair, decisions, form)),
    toTricount: shown.tricountCreations.map((creation) => ({
      ...toCreationRow(tricountCreationKey(creation), creation.line, plan.unmatchedEntries),
      creation,
    })),
    toActual: shown.actualCreations.map((entry) => ({
      ...toCreationRow(actualCreationKey(entry), entry, plan.unmatchedLines),
      entry,
    })),
    updates: updateRows(plan, form),
    pending: shown.pending.map(({ subject, reason, options }) => ({
      subject,
      reason,
      options,
      link: links.get(subject.id),
      candidates: pendingCandidates(subject, plan),
    })),
  };
}

function toLinkRow({ line, entry }: Pair, decisions: Decisions, form: FormState): LinkRow {
  const isByHand = decisions.pairs.get(line.id) === entry.id;
  return {
    line,
    entry,
    box: toBox(linkKey({ line, entry }), form),
    hasUnrelatedNames: !isByHand && haveUnrelatedNames({ line, entry }),
  };
}

function updateRows(plan: Plan, form: FormState): UpdateRow[] {
  return [
    ...standaloneCorrections(plan).map((pair) => ({
      line: pair.line,
      entry: pair.entry,
      box: toBox(correctionKey(pair), form),
    })),
    ...plan.deletions.map((line) => ({ line, box: toBox(deletionKey(line), form) })),
  ];
}

function toBox(key: string, { shown, ticked }: FormState, isSafe = true): Box {
  return { key, isTicked: ticked.has(key) || (isSafe && !shown.has(key)), isRemembered: isSafe };
}

/** Only what is matched to nothing can still be linked. */
function pendingCandidates(subject: Operation, plan: Plan): Operation[] {
  const { unmatchedLines, unmatchedEntries } = plan;
  const others = subject.side === 'actual' ? unmatchedEntries : unmatchedLines;
  const isUnmatched = [...unmatchedLines, ...unmatchedEntries].includes(subject);
  return isUnmatched ? candidatesFor(subject, others).slice(0, MAX_CANDIDATES) : [];
}

export function summarize(done: Plan, dropped: number, t: Translator): string {
  const counts = [
    ['count.links', done.links.length],
    ['count.to_tricount', done.tricountCreations.length],
    ['count.to_actual', done.actualCreations.length],
    ['count.updates', done.corrections.length + done.deletions.length],
  ] as const;
  const details = counts.filter(([, n]) => n > 0).map(([key, n]) => t.text(key, { n }));
  const summary =
    details.length > 0 ? t.text('done', { details: details.join(' · ') }) : t.text('done.nothing');
  return dropped > 0 ? `${summary} ${t.text('done.dropped', { n: dropped })}` : summary;
}
