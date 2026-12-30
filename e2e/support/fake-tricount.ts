/**
 * HTTP server that answers like the Tricount API, in the format observed on a real Tricount.
 *
 * It refuses what Tricount refuses (unknown session, writing before joining) and what would be a
 * bug of the sync (wrong shares, unknown member, duplicate).
 */

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { text } from 'node:stream/consumers';

import { z } from 'zod';

import { addressOf } from './network.ts';
import { Refusal } from './refusal.ts';

export const TOKEN = 'tSECRETTOKEN42';

const loginSchema = z.object({ app_installation_uuid: z.string() });
const joinSchema = z.object({
  all_registry_active: z.array(z.object({ public_identifier_token: z.string() })),
});
const creationSchema = z.object({
  uuid: z.string(),
  description: z.string(),
  amount: z.object({ value: z.string() }),
  membership_uuid_owner: z.string(),
  allocations: z.array(
    z.object({ membership_uuid: z.string(), amount: z.object({ value: z.string() }) }),
  ),
  type_transaction: z.string(),
  date: z.string(),
});

/** Amounts are signed as in the API: expenses negative, incomes and reimbursements positive. */
export interface Operation {
  readonly label: string;
  readonly amount: string;
  readonly payer: string;
  /** By member name. */
  readonly shares: Readonly<Record<string, string>>;
  readonly day: string;
  readonly type?: string;
}

interface Stored extends Required<Operation> {
  readonly uuid: string;
}

function uuidOf(member: string): string {
  return `uuid-${member}`;
}

function money(value: string) {
  // Tricount repeats the currency on each amount; the sync only reads the one of the whole.
  return { value };
}

function membership(name: string) {
  return { RegistryMembershipNonUser: { uuid: uuidOf(name), alias: { display_name: name } } };
}

export class FakeTricount {
  readonly members: string[];
  currency = 'EUR';
  readonly operations: Stored[] = [];
  /** Bodies of the creations, as they came. */
  readonly received: z.infer<typeof creationSchema>[] = [];
  logins = 0;
  isJoined = false;
  /** Answers 429 to everything. */
  isBlocked = false;
  /** Records the operation, then answers 500. */
  failsAfterWriting = false;
  /** Runs before the operations are answered. */
  whileReading: () => Promise<void> = async () => {};
  /** Runs before a creation is answered. */
  whileCreating: () => Promise<void> = async () => {};
  readonly #sessions = new Set<string>();
  readonly #devices = new Map<string, string>();
  readonly #server = createServer((request, response) => {
    void this.#handle(request, response);
  });

  constructor(...members: string[]) {
    this.members = members;
  }

  async start(): Promise<string> {
    return addressOf(this.#server);
  }

  stop(): void {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  // What the members do in the app.

  add(operation: Operation): void {
    this.operations.push({ type: 'NORMAL', uuid: `op-${operation.label}`, ...operation });
  }

  change(label: string, fields: Pick<Operation, 'amount' | 'shares'>): void {
    const index = this.#indexOf(label);
    const [operation] = this.operations.splice(index, 1);
    if (operation !== undefined) {
      this.operations.push({ ...operation, ...fields });
    }
  }

  remove(label: string): void {
    this.operations.splice(this.#indexOf(label), 1);
  }

  /** What Tricount does after a while. */
  forgetSessions(): void {
    this.#sessions.clear();
  }

  #indexOf(label: string): number {
    const index = this.operations.findIndex((operation) => operation.label === label);
    if (index === -1) {
      throw new Error(`No operation called ${label}`);
    }
    return index;
  }

  // API

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const content = await text(request);
    const body: unknown = content === '' ? {} : JSON.parse(content);
    const session = request.headers['x-bunq-client-authentication'];
    const url = new URL(request.url ?? '', 'http://localhost');
    let status = 200;
    let answer: object;
    if (url.pathname.endsWith('/registry-entry')) {
      await this.whileCreating();
    } else if (url.pathname.endsWith('/registry')) {
      await this.whileReading();
    }
    try {
      answer = { Response: this.#answer(`${request.method}`, url, body, session) };
    } catch (error) {
      status = error instanceof Refusal ? error.status : 400;
      answer = { Error: [{ error_description: String(error) }] };
    }
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  }

  #answer(
    method: string,
    { pathname, searchParams }: URL,
    body: unknown,
    token: string | string[] | undefined,
  ): object[] {
    if (this.isBlocked) {
      throw new Refusal(429, 'Too many requests');
    }
    const route = `${method} ${pathname}`;
    if (route === 'POST /v1/session-registry-installation') {
      return this.#logIn(loginSchema.parse(body).app_installation_uuid, token);
    }
    if (typeof token !== 'string' || !this.#sessions.has(token)) {
      throw new Refusal(401, 'unknown session');
    }
    switch (route) {
      case 'GET /v1/user/3/registry': {
        const isFound = searchParams.get('public_identifier_token') === TOKEN;
        return isFound ? [{ Registry: this.#registry() }] : [];
      }
      case 'POST /v1/user/3/registry-synchronization': {
        const { all_registry_active: active } = joinSchema.parse(body);
        this.isJoined = active.some((registry) => registry.public_identifier_token === TOKEN);
        return [{ RegistrySynchronization: {} }];
      }
      case 'POST /v1/user/3/registry/7/registry-entry': {
        return this.#create(creationSchema.parse(body));
      }
      default: {
        throw new Refusal(404, `${route} is not simulated`);
      }
    }
  }

  #logIn(device: string, token: string | string[] | undefined): object[] {
    const known = this.#devices.get(device);
    if (known !== undefined && token !== known) {
      throw new Refusal(400, 'app_installation_uuid already in use');
    }
    this.logins += 1;
    const deviceToken = known ?? randomUUID();
    this.#devices.set(device, deviceToken);
    const session = randomUUID();
    this.#sessions.add(session);
    return [
      { Token: { token: session } },
      { TokenDevice: { token: deviceToken } },
      { UserPerson: { id: 3 } },
    ];
  }

  #create(body: z.infer<typeof creationSchema>): object[] {
    const nameOf = (uuid: string) => {
      const name = this.members.find((member) => uuidOf(member) === uuid);
      if (name === undefined) {
        throw new Refusal(400, 'unknown member');
      }
      return name;
    };
    if (!this.isJoined) {
      throw new Refusal(403, 'Tricount not joined');
    }
    const shares: Record<string, string> = {};
    for (const { membership_uuid: uuid, amount } of body.allocations) {
      shares[nameOf(uuid)] = amount.value;
    }
    const sum = body.allocations.reduce((total, { amount }) => total + Number(amount.value), 0);
    if (sum.toFixed(2) !== body.amount.value) {
      throw new Refusal(400, 'the shares miss the total');
    }
    if (this.operations.some(({ uuid }) => uuid === body.uuid)) {
      throw new Refusal(400, 'operation created twice');
    }
    this.received.push(body);
    this.operations.push({
      uuid: body.uuid,
      label: body.description,
      amount: body.amount.value,
      payer: nameOf(body.membership_uuid_owner),
      shares,
      day: body.date.slice(0, 10),
      type: body.type_transaction,
    });
    if (this.failsAfterWriting) {
      throw new Refusal(500, 'simulated failure');
    }
    return [{ Id: { id: this.operations.length } }];
  }

  #registry(): object {
    return {
      id: 7,
      title: 'Flat',
      currency: this.currency,
      memberships: this.members.map((member) => membership(member)),
      all_registry_entry: this.operations.map((operation) => ({
        RegistryEntry: {
          uuid: operation.uuid,
          description: operation.label,
          amount: money(operation.amount),
          membership_owned: membership(operation.payer),
          allocations: Object.entries(operation.shares).map(([name, value]) => ({
            membership: membership(name),
            amount: money(value),
            type: 'AMOUNT',
          })),
          type_transaction: operation.type,
          status: 'ACTIVE',
          date: `${operation.day} 12:00:00.000000`,
        },
      })),
    };
  }
}
