/** Between what the Tricount API returns and the domain. */

import type { Cents, Day, Entry, Kind } from '../../planning/operations.ts';
import { creationId } from '../../planning/plan.ts';
import type { Creation } from '../../planning/plan.ts';
import { SyncError } from '../../sync/sync-error.ts';
import type { NewRegistryEntry, Registry, RegistryEntry } from './api.ts';

const KIND_OF = {
  NORMAL: 'expense',
  INCOME: 'income',
  BALANCE: 'reimbursement',
} as const satisfies Record<RegistryEntry['type_transaction'], Kind>;

const TYPE_OF = {
  expense: 'NORMAL',
  income: 'INCOME',
  reimbursement: 'BALANCE',
} as const satisfies Record<Kind, RegistryEntry['type_transaction']>;

export interface Member {
  readonly uuid: string;
  readonly name: string;
}

/** An operation whose shares do not add up to its total. */
export interface Anomaly {
  readonly label: string;
  readonly day: Day;
  readonly gap: Cents;
}

export function membersOf(registry: Registry): Member[] {
  return registry.memberships.map(({ uuid, alias }) => ({ uuid, name: alias.display_name }));
}

export function findMember(members: readonly Member[], name: string): Member {
  const [found, ...more] = members.filter(
    (m) => m.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const names = members.map((member) => member.name).join(', ');
  if (found === undefined) {
    throw new SyncError('member_not_found', { name, names });
  }
  if (more.length > 0) {
    throw new SyncError('member_ambiguous', { name, names });
  }
  return found;
}

function toCents({ value }: { value: string }): Cents {
  return Math.round(Number(value) * 100);
}

/**
 * Effect of an operation on the balance of each member, by UUID.
 *
 * Tricount stores expenses as negative amounts and incomes as positive ones: with the signs kept,
 * one formula covers both. The app stores reimbursements as negative too, other clients as positive:
 * they mean the same.
 */
function effectsOf(entry: RegistryEntry): Map<string, Cents> {
  const isReimbursement = entry.type_transaction === 'BALANCE';
  const sign = isReimbursement && toCents(entry.amount) > 0 ? 1 : -1;
  const effects = new Map<string, Cents>();
  const add = (uuid: string, amount: Cents) => effects.set(uuid, (effects.get(uuid) ?? 0) + amount);
  add(entry.membership_owned.uuid, sign * toCents(entry.amount));
  for (const { membership, amount } of entry.allocations) {
    add(membership.uuid, -sign * toCents(amount));
  }
  return effects;
}

/** The API gives no time zone; UTC is an assumption shared with other clients. */
function toDay(date: string, timeZone: string): Day {
  const instant = Temporal.PlainDateTime.from(date).toZonedDateTime('UTC');
  return instant.withTimeZone(timeZone).toPlainDate().toString();
}

export function toEntries(
  registry: Registry,
  me: Member,
  timeZone: string,
): { entries: Entry[]; anomalies: Anomaly[] } {
  const names = new Map(membersOf(registry).map(({ uuid, name }) => [uuid, name]));
  const entries: Entry[] = [];
  const anomalies: Anomaly[] = [];
  for (const raw of registry.all_registry_entry.filter(({ status }) => status === 'ACTIVE')) {
    const effects = effectsOf(raw);
    const label = raw.description ?? '';
    const day = toDay(raw.date, timeZone);
    const gap = Math.abs([...effects.values()].reduce((sum, amount) => sum + amount, 0));
    if (gap > 0) {
      anomalies.push({ label, day, gap });
    }
    entries.push({
      side: 'tricount',
      id: raw.uuid,
      day,
      label,
      kind: KIND_OF[raw.type_transaction],
      total: Math.abs(toCents(raw.amount)),
      payer: names.get(raw.membership_owned.uuid) ?? '?',
      paidByMe: raw.membership_owned.uuid === me.uuid,
      amount: effects.get(me.uuid) ?? 0,
    });
  }
  return { entries, anomalies };
}

export function toNewEntry(
  creation: Creation,
  label: string,
  registry: Registry,
): NewRegistryEntry {
  const members = membersOf(registry);
  // As the app stores them: see `effectsOf`.
  const sign = creation.kind === 'income' ? 1 : -1;
  const money = (amount: Cents) => ({
    value: ((sign * amount) / 100).toFixed(2),
    currency: registry.currency,
  });
  return {
    uuid: creationId(creation.line),
    description: label,
    amount: money(creation.total),
    membership_uuid_owner: findMember(members, creation.payer).uuid,
    allocations: [...creation.shares].map(([name, share]) => ({
      membership_uuid: findMember(members, name).uuid,
      amount: money(share),
      type: 'AMOUNT',
    })),
    type_transaction: TYPE_OF[creation.kind],
    status: 'ACTIVE',
    // Noon UTC reads as the same day in any time zone where Tricount is used.
    date: `${creation.line.day} 12:00:00.000000`,
  };
}
