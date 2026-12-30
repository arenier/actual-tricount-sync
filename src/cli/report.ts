/** The plan as text, for the command line. */

import type { Translator } from '../i18n/translator.ts';
import { withoutDoubts } from '../planning/doubts.ts';
import type { Doubts } from '../planning/doubts.ts';
import { refOf } from '../planning/operations.ts';
import type { Day, Operation } from '../planning/operations.ts';
import { isEmpty } from '../planning/plan.ts';
import type { Creation, Pending, Plan } from '../planning/plan.ts';
import type { Snapshot } from '../sync/synchronizer.ts';

function describe(operation: Operation, t: Translator): string {
  const ref = operation.side === 'actual' ? `[${refOf(operation)}] ` : '';
  const label = operation.label === '' ? t.text('purpose.untitled') : operation.label;
  return `${ref}${t.day(operation.day)}  ${t.signed(operation.amount)}  ${label}`;
}

function describeCreation(creation: Creation, t: Translator): string {
  const { kind, total, payer } = creation;
  const shares = [...creation.shares].map(([name, share]) => `${name} ${t.money(share)}`);
  const paid = t.text('paid', { kind: t.text(`kind.${kind}`), total: t.money(total), payer });
  return `${describe(creation.line, t)}  ->  ${t.creation(creation)}, ${paid} (${shares.join(', ')})`;
}

function describePending({ subject, reason, options }: Pending, t: Translator): string {
  const ref = subject.side === 'actual' ? refOf(subject) : '';
  const hints = options.map((option) => `\n      --answer ${ref}=${option}`);
  return `${describe(subject, t)}: ${t.reason(reason)}${hints.join('')}`;
}

export function printPlan(plan: Plan, t: Translator, doubts: Doubts = new Map()): void {
  const safe = withoutDoubts(plan, doubts);

  const sections = [
    [
      'identical',
      plan.links.map(({ line, entry }) => `${describe(line, t)}  <->  ${describe(entry, t)}`),
    ],
    ['to_tricount', safe.tricountCreations.map((creation) => describeCreation(creation, t))],
    ['to_actual', safe.actualCreations.map((entry) => describe(entry, t))],
    [
      'doubtful',
      [...doubts.values()].map(
        ({ operation, lookalike }) => `${describe(operation, t)}  <?>  ${describe(lookalike, t)}`,
      ),
    ],
    [
      'updates',
      [
        ...plan.corrections.map(
          ({ line, entry }) => `${describe(line, t)}  ->  ${t.signed(entry.amount)}`,
        ),
        ...plan.deletions.map((line) => `${describe(line, t)}: ${t.text('deleted')}`),
      ],
    ],
    ['pending', plan.pending.map((pending) => describePending(pending, t))],
  ] as const;
  for (const [name, items] of sections) {
    if (items.length > 0) {
      console.log(`\n${t.text(`section.${name}`)} (${items.length})`);
      console.log(items.map((item) => `  ${item}`).join('\n'));
    }
  }
  if (isEmpty(plan)) {
    console.log(`\n${t.text('up_to_date')}`);
  }
}

export function printBalances(
  { anomalies, actualBalance, tricountBalance }: Snapshot,
  { olderGap }: Plan,
  since: Day,
  t: Translator,
): void {
  for (const { label, day, gap } of anomalies) {
    console.error(t.text('anomaly', { label, day: t.day(day), gap: t.money(gap) }));
  }
  const day = t.day(since);
  const balances = [
    `${t.text('balance.actual')} ${t.signed(actualBalance)}`,
    `${t.text('balance.tricount')} ${t.signed(tricountBalance)}`,
    `${t.text('balance.gap', { day })} ${t.signed(actualBalance - tricountBalance - olderGap)}`,
  ];
  console.log(`\n${balances.join('   ')}`);
  if (olderGap !== 0) {
    console.log(t.text('balance.older', { day, gap: t.signed(olderGap) }));
  }
}
