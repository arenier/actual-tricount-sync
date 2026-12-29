/**
 * The unofficial API of Tricount, reduced to what the sync needs: log in, read, create.
 *
 * Its protocol is the one of https://pypi.org/project/tricount-api/, the place to look at when
 * Tricount changes something.
 */

import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { SyncError } from '../../sync/sync-error.ts';

const BASE_URL = 'https://api.tricount.bunq.com';
const SESSION_HEADER = 'X-Bunq-Client-Authentication';
/** Milliseconds. Tricount announces 7 days. */
const SESSION_LIFETIME = 6 * 24 * 3600 * 1000;
/** Milliseconds. */
const TIMEOUT = 30_000;

/** Objects come wrapped in their type: `{ RegistryMembershipNonUser: { … } }`. */
function unwrapped<T extends z.ZodType>(schema: T) {
  return z.record(z.string(), schema).transform((wrapper, context) => {
    const [value] = Object.values(wrapper);
    if (value === undefined) {
      context.addIssue('empty wrapper');
      return z.NEVER;
    }
    return value;
  });
}

const amountSchema = z.object({ value: z.string().regex(/^-?\d+(?:\.\d+)?$/u) });
const memberReferenceSchema = unwrapped(z.object({ uuid: z.string() }));

export const registrySchema = z.object({
  id: z.number(),
  title: z.string(),
  currency: z.string(),
  memberships: z.array(
    unwrapped(z.object({ uuid: z.string(), alias: z.object({ display_name: z.string() }) })),
  ),
  all_registry_entry: z
    .array(
      unwrapped(
        z.object({
          uuid: z.string(),
          description: z.string().nullish(),
          amount: amountSchema,
          membership_owned: memberReferenceSchema,
          allocations: z.array(
            z.object({ membership: memberReferenceSchema, amount: amountSchema }),
          ),
          type_transaction: z.enum(['NORMAL', 'INCOME', 'BALANCE']),
          status: z.string(),
          date: z.string(),
        }),
      ),
    )
    .default([]),
});
/** A Tricount, as its API returns it. */
export type Registry = z.infer<typeof registrySchema>;
export type RegistryEntry = Registry['all_registry_entry'][number];

const registryAnswerSchema = z.object({
  Response: z.array(z.object({ Registry: registrySchema.optional() })),
});

const loginAnswerSchema = z.object({
  Response: z.array(
    z.object({
      Token: z.object({ token: z.string() }).optional(),
      TokenDevice: z.object({ token: z.string() }).optional(),
      UserPerson: z.object({ id: z.number() }).optional(),
    }),
  ),
});

/** The "device" Tricount knows this tool as, and its current session. */
const deviceSchema = z.object({
  appId: z.string(),
  publicKey: z.string(),
  deviceToken: z.string(),
  userId: z.number(),
  sessionToken: z.string(),
  sessionExpiresAt: z.number(),
});
type Device = z.infer<typeof deviceSchema>;

/** Body of a creation. */
export interface NewRegistryEntry {
  readonly uuid: string;
  readonly description: string;
  readonly amount: { readonly value: string; readonly currency: string };
  readonly membership_uuid_owner: string;
  readonly allocations: readonly {
    readonly membership_uuid: string;
    readonly amount: { readonly value: string; readonly currency: string };
    readonly type: 'AMOUNT';
  }[];
  readonly type_transaction: RegistryEntry['type_transaction'];
  readonly status: 'ACTIVE';
  readonly date: string;
}

export interface TricountApiOptions {
  /** Last segment of the sharing link: a secret that must stay out of every message. */
  readonly token: string;
  readonly stateDir: string;
  readonly userAgent: string;
  readonly baseUrl?: string | undefined;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

function parsed<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    // The details would quote the answer, tokens included.
    throw new SyncError('tricount_unexpected');
  }
  return result.data;
}

function toError(status: number): SyncError {
  switch (status) {
    case 404: {
      return new SyncError('tricount_404');
    }
    case 422: {
      return new SyncError('tricount_422');
    }
    case 429: {
      return new SyncError('tricount_429');
    }
    default: {
      return new SyncError('tricount_status', { status });
    }
  }
}

/** The reason of a network failure, without the URL, which holds the sharing token. */
function reasonOf(error: unknown): string {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (cause instanceof Error) {
    return 'code' in cause && typeof cause.code === 'string' ? cause.code : cause.name;
  }
  return 'unknown';
}

export class TricountApi {
  readonly #token: string;
  readonly #deviceFile: string;
  readonly #stateDir: string;
  readonly #userAgent: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;

  constructor(options: TricountApiOptions) {
    this.#token = options.token;
    this.#stateDir = options.stateDir;
    this.#deviceFile = join(options.stateDir, 'tricount.json');
    this.#userAgent = options.userAgent;
    this.#baseUrl = options.baseUrl ?? BASE_URL;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  async read(): Promise<Registry> {
    const path = `registry?${new URLSearchParams({ public_identifier_token: this.#token }).toString()}`;
    const known = await this.#loadDevice();
    const device = this.#isFresh(known) ? known : await this.#logIn(known);
    let response = await this.#request(device, path);
    if (response.status === 401 || response.status === 403) {
      // Revoked before its term.
      response = await this.#request(await this.#logIn(device), path);
    }
    const answer = parsed(registryAnswerSchema, await this.#bodyOf(response));
    const registry = answer.Response.find((item) => item.Registry !== undefined)?.Registry;
    if (registry === undefined) {
      throw new SyncError('tricount_404');
    }
    return registry;
  }

  /**
   * Joining is what opening the link in the app does: required to write, invisible to the members.
   */
  async create(registry: Registry, entries: readonly NewRegistryEntry[]): Promise<void> {
    const known = await this.#loadDevice();
    const device = this.#isFresh(known) ? known : await this.#logIn(known);
    await this.#bodyOf(
      await this.#request(device, 'registry-synchronization', {
        all_registry_active: [{ public_identifier_token: this.#token }],
        all_registry_archived: [],
        all_registry_deleted: [],
      }),
    );
    for (const entry of entries) {
      // One at a time: Tricount quickly blocks bursts.
      // oxlint-disable-next-line no-await-in-loop
      const response = await this.#request(device, `registry/${registry.id}/registry-entry`, entry);
      // oxlint-disable-next-line no-await-in-loop
      await this.#bodyOf(response);
    }
  }

  #isFresh(device: Device | undefined): device is Device {
    return device !== undefined && device.sessionExpiresAt > this.#now();
  }

  /** Tricount quickly blocks repeated logins (429), so a session is reused while it lasts. */
  async #loadDevice(): Promise<Device | undefined> {
    try {
      const content: unknown = JSON.parse(await readFile(this.#deviceFile, 'utf8'));
      return deviceSchema.safeParse(content).data;
    } catch {
      // First run, or an unreadable file: a new device replaces it.
      return undefined;
    }
  }

  /** A device registers once; its token is then required to log in again. */
  async #logIn(known: Device | undefined): Promise<Device> {
    const appId = known?.appId ?? randomUUID();
    const publicKey = known?.publicKey ?? newPublicKey();
    const response = await this.#send('session-registry-installation', {
      headers: { 'app-id': appId, ...(known && { [SESSION_HEADER]: known.deviceToken }) },
      body: {
        app_installation_uuid: appId,
        client_public_key: publicKey,
        device_description: 'Android',
      },
    });
    const { Response: items } = parsed(loginAnswerSchema, await this.#bodyOf(response));
    const sessionToken = items.find((item) => item.Token)?.Token?.token;
    const deviceToken =
      items.find((item) => item.TokenDevice)?.TokenDevice?.token ?? known?.deviceToken;
    const userId = items.find((item) => item.UserPerson)?.UserPerson?.id;
    if (sessionToken === undefined || deviceToken === undefined || userId === undefined) {
      throw new SyncError('tricount_unexpected');
    }
    const sessionExpiresAt = this.#now() + SESSION_LIFETIME;
    const device = { appId, publicKey, deviceToken, userId, sessionToken, sessionExpiresAt };
    await mkdir(this.#stateDir, { recursive: true, mode: 0o700 });
    await writeFile(this.#deviceFile, JSON.stringify(device), { mode: 0o600 });
    return device;
  }

  async #request(device: Device, path: string, body?: object): Promise<Response> {
    const headers = { 'app-id': device.appId, [SESSION_HEADER]: device.sessionToken };
    return this.#send(`user/${device.userId}/${path}`, { headers, body });
  }

  async #send(
    path: string,
    { headers, body }: { headers: Record<string, string>; body?: object | undefined },
  ): Promise<Response> {
    try {
      return await this.#fetch(`${this.#baseUrl}/v1/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': this.#userAgent,
          'X-Bunq-Client-Request-Id': randomUUID(),
          ...headers,
        },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (error) {
      throw new SyncError('tricount_unreachable', { detail: reasonOf(error) });
    }
  }

  async #bodyOf(response: Response): Promise<unknown> {
    if (!response.ok) {
      throw toError(response.status);
    }
    try {
      return await response.json();
    } catch {
      throw new SyncError('tricount_unexpected');
    }
  }
}

function newPublicKey(): string {
  const { publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return publicKey;
}
