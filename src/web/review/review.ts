/** Between the plan and the page: the form into decisions, the plan into rows. */

import type { Translator } from '../../i18n/translator.ts';
import {
  candidatesFor,
  coupleKey,
  findLookalike,
  haveUnrelatedNames,
} from '../../planning/matching.ts';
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

interface CreationRow {
  readonly box: Box;
  readonly lookalike: Operation | undefined;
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

export function toReview(plan: Plan, decisions: Decisions, form: FormState): Review {
  const corrections = standaloneCorrections(plan);
  const toCreationRow = creationRows(decisions, form);
  return {
    identical: plan.links.map(({ line, entry }) => ({
      line,
      entry,
      box: toBox(linkKey({ line, entry }), form),
      hasUnrelatedNames:
        haveUnrelatedNames({ line, entry }) && decisions.pairs.get(line.id) !== entry.id,
    })),
    toTricount: plan.tricountCreations.map((creation) => ({
      ...toCreationRow(tricountCreationKey(creation), creation.line, plan.unmatchedEntries),
      creation,
    })),
    toActual: plan.actualCreations.map((entry) => ({
      ...toCreationRow(actualCreationKey(entry), entry, plan.unmatchedLines),
      entry,
    })),
    updates: [
      ...corrections.map((pair) => ({
        line: pair.line,
        entry: pair.entry,
        box: toBox(correctionKey(pair), form),
      })),
      ...plan.deletions.map((line) => ({ line, box: toBox(deletionKey(line), form) })),
    ],
    pending: plan.pending.map(({ subject, reason, options }) => ({
      subject,
      reason,
      options,
      candidates: pendingCandidates(subject, plan),
    })),
  };
}

function toBox(key: string, { shown, ticked }: FormState, isSafe = true): Box {
  return { key, isTicked: ticked.has(key) || (isSafe && !shown.has(key)), isRemembered: isSafe };
}

function creationRows({ separated }: Decisions, form: FormState) {
  return (key: string, operation: Operation, others: readonly Operation[]): CreationRow => {
    const doubts = others.filter(
      (other) =>
        !separated.has(coupleKey(operation.id, other.id)) &&
        !separated.has(coupleKey(other.id, operation.id)),
    );
    const lookalike = findLookalike(operation, doubts);
    return {
      box: toBox(key, form, lookalike === undefined),
      lookalike,
      candidates: candidatesFor(operation, others).slice(0, MAX_CANDIDATES),
    };
  };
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
