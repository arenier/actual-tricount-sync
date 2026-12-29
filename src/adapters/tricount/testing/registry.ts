/** Answers in the format observed on a real Tricount. */

export const ME = 'uuid-me';
export const LEA = 'uuid-lea';
export const TOM = 'uuid-tom';

function aMembership(uuid: string) {
  return { RegistryMembershipNonUser: { uuid } };
}

export function aMember(uuid: string, name: string) {
  return {
    RegistryMembershipNonUser: { id: 1, uuid, alias: { display_name: name }, status: 'ACTIVE' },
  };
}

export interface Operation {
  readonly name: string;
  readonly amount: string;
  readonly payer: string;
  readonly shares: Readonly<Record<string, string>>;
  readonly type?: string;
  readonly status?: string;
  readonly date?: string;
}

export function anOperation({ name, amount, payer, shares, ...options }: Operation) {
  const { type = 'NORMAL', status = 'ACTIVE', date = '2026-12-01 12:00:00.000000' } = options;
  return {
    RegistryEntry: {
      id: 1,
      uuid: name,
      description: name,
      amount: { value: amount, currency: 'EUR' },
      membership_owned: aMembership(payer),
      allocations: Object.entries(shares).map(([uuid, value]) => ({
        membership: aMembership(uuid),
        amount: { value, currency: 'EUR' },
        type: 'AMOUNT',
      })),
      type_transaction: type,
      status,
      date,
    },
  };
}

export function aRegistry(operations: readonly object[] = []) {
  return {
    id: 1,
    title: 'Holidays',
    currency: 'EUR',
    memberships: [aMember(ME, 'Alex'), aMember(LEA, 'Lea'), aMember(TOM, 'Tom')],
    all_registry_entry: operations,
  };
}
