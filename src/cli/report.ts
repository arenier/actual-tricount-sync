/** The plan as text, for the command line. */

import type { Translator } from '../i18n/translator.ts';
import { refOf } from '../planning/operations.ts';
import type { Operation } from '../planning/operations.ts';
import { isEmpty } from '../planning/plan.ts';
import type { Creation, Pending, Plan } from '../planning/plan.ts';
import type { Snapshot } from '../sync/synchronizer.ts';

export function printPlan(plan: Plan, t: Translator): void {
  function describe(operation: Operation): string {
    const ref = operation.side === 'actual' ? `[${refOf(operation)}] ` : '';
    const label = operation.label === '' ? t.text('purpose.untitled') : operation.label;
    return `${ref}${t.day(operation.day)}  ${t.signed(operation.amount)}  ${label}`;
  }

  function describeCreation(creation: Creation): string {
    const { kind, total, payer } = creation;
    const shares = [...creation.shares].map(([name, share]) => `${name} ${t.money(share)}`);
    const paid = t.text('paid', { kind: t.text(`kind.${kind}`), total: t.money(total), payer });
    return `${describe(creation.line)}  ->  ${t.creation(creation)}, ${paid} (${shares.join(', ')})`;
  }

  function describePending({ subject, reason, options }: Pending): string {
    const ref = subject.side === 'actual' ? refOf(subject) : '';
    const hints = options.map((option) => `\n      --answer ${ref}=${option}`);
    return `${describe(subject)}: ${t.reason(reason)}${hints.join('')}`;
  }

  const sections = [
    [
      'identical',
      plan.links.map(({ line, entry }) => `${describe(line)}  <->  ${describe(entry)}`),
    ],
    ['to_tricount', plan.tricountCreations.map((creation) => describeCreation(creation))],
    ['to_actual', plan.actualCreations.map((entry) => describe(entry))],
    [
      'updates',
      [
        ...plan.corrections.map(
          ({ line, entry }) => `${describe(line)}  ->  ${t.signed(entry.amount)}`,
        ),
        ...plan.deletions.map((line) => `${describe(line)}: ${t.text('deleted')}`),
      ],
    ],
    ['pending', plan.pending.map((pending) => describePending(pending))],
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
  t: Translator,
): void {
  for (const { label, day, gap } of anomalies) {
    console.error(t.text('anomaly', { label, day: t.day(day), gap: t.money(gap) }));
  }
  const balances = [
    `${t.text('balance.actual')} ${t.signed(actualBalance)}`,
    `${t.text('balance.tricount')} ${t.signed(tricountBalance)}`,
    `${t.text('balance.gap')} ${t.signed(actualBalance - tricountBalance)}`,
  ];
  console.log(`\n${balances.join('   ')}`);
}
