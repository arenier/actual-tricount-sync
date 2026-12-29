import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SyncError } from '../../sync/sync-error.ts';
import { TOKEN } from '../../settings/testing/environment.ts';
import { TricountApi } from './api.ts';
import { aRegistry } from './testing/registry.ts';

const LOGIN = 'POST /v1/session-registry-installation';
const READ = `GET /v1/user/7/registry?public_identifier_token=${TOKEN}`;
const A_WEEK = 7 * 24 * 3600 * 1000;

/** Answers at the HTTP level and keeps every request. */
class FakeTricount {
  readonly requests: string[] = [];
  /** Of the reads. */
  nextStatus = 200;
  isCut = false;

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    this.requests.push(`${init?.method} ${url.pathname}${url.search}`);
    if (init?.method === 'POST') {
      return Response.json({
        Response: [
          { Token: { token: 's' } },
          { TokenDevice: { token: 'd' } },
          { UserPerson: { id: 7 } },
        ],
      });
    }
    if (this.isCut) {
      throw new TypeError('fetch failed', { cause: new Error(`failure on ${url.href}`) });
    }
    const { nextStatus: status } = this;
    this.nextStatus = 200;
    return Response.json({ Response: [{ Registry: aRegistry() }] }, { status });
  };
}

describe('TricountApi', () => {
  let folder: string;
  let tricount: FakeTricount;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'tricount-api-'));
    tricount = new FakeTricount();
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  /** Each call acts as a new start of the program. */
  async function read(now = 0) {
    const options = { token: TOKEN, stateDir: join(folder, 'state'), userAgent: 'test' };
    return new TricountApi({ ...options, fetch: tricount.fetch, now: () => now }).read();
  }

  it('changes nothing when reading, and reuses its session', async () => {
    await read();

    await expect(read()).resolves.toMatchObject({ title: 'Holidays' });
    expect(tricount.requests).toStrictEqual([LOGIN, READ, READ]);
  });

  it('keeps its access tokens readable by their owner only', async () => {
    await read();
    const files = await readdir(join(folder, 'state'));
    const { mode } = await stat(join(folder, 'state', 'tricount.json'));

    expect(files).toStrictEqual(['tricount.json']);
    expect((mode % 0o1000).toString(8)).toBe('600');
  });

  it('renews a revoked session', async () => {
    tricount.nextStatus = 401;
    await read();

    expect(tricount.requests).toStrictEqual([LOGIN, READ, LOGIN, READ]);
  });

  it('renews an expired session', async () => {
    await read();
    await read(A_WEEK);

    expect(tricount.requests).toStrictEqual([LOGIN, READ, LOGIN, READ]);
  });

  it.each([
    { status: 404, code: 'tricount_404' },
    { status: 422, code: 'tricount_422' },
    { status: 429, code: 'tricount_429' },
    { status: 500, code: 'tricount_status' },
  ])('explains the status $status', async ({ status, code }) => {
    tricount.nextStatus = status;

    await expect(read()).rejects.toMatchObject({ code });
  });

  it('does not repeat the sharing token when the connection is cut', async () => {
    tricount.isCut = true;

    await expect(read()).rejects.toStrictEqual(
      new SyncError('tricount_unreachable', { detail: 'Error' }),
    );
  });
});
