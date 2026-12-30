import { beforeEach, describe, expect, it, vi } from 'vitest';

import { daysBefore } from '../planning/operations.ts';
import type { Entry, Line } from '../planning/operations.ts';
import { isEmpty, keepOnly } from '../planning/plan.ts';
import type { Plan } from '../planning/plan.ts';
import { makePlan } from '../planning/planner.ts';
import {
  aLine,
  anEntry,
  anEntryOfMine,
  aSplitLine,
  aTransfer,
  DAY,
} from '../planning/testing/builders.ts';
import { SyncError } from '../sync/sync-error.ts';
import type { Confirmation, Snapshot, Synchronization } from '../sync/synchronizer.ts';
import { createApp } from './app.ts';

const PASSWORD = 'correct horse battery';
const HOME = 'http://localhost/';
const SETTINGS = {
  currency: 'EUR',
  since: '2026-11-20',
  actualPassword: 'secret of Actual',
  tricountToken: 'tEXAMPLE',
  appPassword: undefined,
};

class InMemorySynchronizer implements Synchronization {
  entries: Entry[] = [anEntry('Cinema', -1200), anEntry('Bakery', -400)];
  lines: Line[] = [
    aLine('a', -400, { payee: 'Miller' }),
    aSplitLine('b', 1600, -3200),
    aTransfer('c', 2000),
  ];
  actualBalance = 0;
  error: Error | undefined;
  whileReading: () => Promise<void | null> = async () => {};
  readonly applied: Plan[] = [];

  async read(): Promise<Snapshot> {
    await this.whileReading();
    if (this.error) {
      throw this.error;
    }
    return {
      title: 'Flat',
      me: 'Me',
      others: ['Lea'],
      entries: this.entries,
      lines: this.lines,
      deletedLinks: new Set(),
      anomalies: [],
      actualBalance: this.actualBalance,
      tricountBalance: 0,
    };
  }

  async apply({ since, decisions, keys }: Confirmation): Promise<Plan> {
    const done = keepOnly(makePlan(await this.read(), since, decisions), keys ?? new Set());
    this.applied.push(done);
    return done;
  }
}

/** Values of the fields called `name`. */
function valuesOf(html: string, name: string): string[] {
  const found = html.matchAll(new RegExp(`name="${name}"\\s+value="([^"]+)"`, 'gu'));
  return [...found].flatMap(([, value]) => value ?? []);
}

/** From the start of each key to the state of its box. */
function boxesOf(html: string): Record<string, boolean | undefined> {
  const found = html.matchAll(/name="key"\s+value="([^"|]+\|[^"|]+)([^>]*)>/gu);
  const boxes: Record<string, boolean | undefined> = {};
  for (const [, key = '', rest] of found) {
    boxes[key] = rest?.includes('checked');
  }
  return boxes;
}

/** The boxes to send back ticked. */
function keysOf(html: string, isKept: (key: string) => boolean): [string, string][] {
  return valuesOf(html, 'key')
    .filter((key) => isKept(key))
    .map((key) => ['key', key]);
}

function locationOf(response: Response): URL {
  return new URL(response.headers.get('Location') ?? '', HOME);
}

function basic(password: string, name = ''): HeadersInit {
  return { Authorization: `Basic ${btoa(`${name}:${password}`)}` };
}

describe('createApp', () => {
  let synchronizer: InMemorySynchronizer;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    synchronizer = new InMemorySynchronizer();
    app = createApp(synchronizer, SETTINGS);
  });

  async function open(path = '', headers: HeadersInit = {}): Promise<string> {
    const response = await app.request(HOME + path, { headers });
    return response.text();
  }

  /** Sends the form shown in `html`, with these fields filled in. */
  async function submit(html: string, fields: [string, string][]): Promise<Response> {
    const hidden = ['form_token', 'since', 'shown'].flatMap((name) =>
      valuesOf(html, name).map((value) => [name, value]),
    );
    const body = new URLSearchParams([...hidden, ...fields]);
    return app.request(HOME, { method: 'POST', body });
  }

  async function adjust(html: string, fields: [string, string][]): Promise<string> {
    const response = await submit(html, fields);
    return response.text();
  }

  it('shows the three lists and what is pending', async () => {
    const html = await open();

    expect(boxesOf(html)).toStrictEqual({
      'link|a': true,
      'tricount|b': true,
      'actual|Cinema': true,
    });
    expect(html).toContain('the names have nothing in common');
    expect(html).toContain('a reimbursement to Lea');
  });

  it('speaks the language of the browser, English by default', async () => {
    await expect(open('', { 'Accept-Language': 'fr-FR,fr;q=0.9' })).resolves.toContain(
      'À vous de trancher',
    );
    await expect(open('', { 'Accept-Language': 'de' })).resolves.toContain('For you to settle');
  });

  it('applies only what is ticked', async () => {
    const html = await open();
    const links = keysOf(html, (key) => key.startsWith('link'));
    const response = await submit(html, [['action', 'apply'], ...links]);
    const { pathname, search } = locationOf(response);

    expect(synchronizer.applied).toMatchObject([{ tricountCreations: [], actualCreations: [] }]);
    expect(synchronizer.applied[0]?.links).toHaveLength(1);
    expect([response.status, pathname]).toStrictEqual([303, '/']);
    const next = await open(search);
    expect(next).toContain('Done. Links: 1.');
    expect(next).not.toContain('Reading Actual and Tricount');
  });

  it('still says what was written when it cannot read afterwards', async () => {
    const response = await submit(await open(), [['action', 'apply']]);
    synchronizer.error = new SyncError('tricount_429');
    const next = await open(locationOf(response).search);

    expect(next).toContain('Nothing was written');
    expect(next).toContain('Wait at least ten minutes');
  });

  it('skips what changed since the page was shown', async () => {
    const html = await open();
    synchronizer.entries = [anEntry('Cinema', -1500)];
    const creations = keysOf(html, (key) => key.startsWith('actual'));
    const response = await submit(html, [['action', 'apply'], ...creations]);
    const { search } = locationOf(response);

    expect(synchronizer.applied.map((plan) => isEmpty(plan))).toStrictEqual([true]);
    await expect(open(search)).resolves.toContain('the data changed in the meantime: 1');
  });

  it('keeps the other boxes as they were when adjusting', async () => {
    const html = await open();
    const ticked = keysOf(html, (key) => !key.startsWith('actual'));
    const adjusted = await adjust(html, [...ticked, ['answer:c', 'Lea']]);

    expect(boxesOf(adjusted)).toStrictEqual({
      'link|a': true,
      'tricount|b': true,
      'tricount|c': true,
      'actual|Cinema': false,
    });
    expect(synchronizer.applied).toStrictEqual([]);
  });

  it('links by hand after separating', async () => {
    const separated = await adjust(await open(), [['separate', 'a|Bakery']]);
    const linked = await adjust(separated, [
      ['separated', 'a|Bakery'],
      ['pair_entry:Cinema', 'a'],
    ]);

    // No doubt left on the bakery: the user just said they differ.
    expect(boxesOf(separated)).not.toHaveProperty(['link|a']);
    expect(boxesOf(separated)).toHaveProperty(['actual|Bakery'], true);
    expect(boxesOf(linked)).toMatchObject({ 'link|a': true });
    expect(linked).toContain('The amount will be corrected in Actual');
  });

  it('leaves both rows in place when linking by hand, until it is undone', async () => {
    const html = await open();
    const ticked = keysOf(html, () => true);
    const linked = await adjust(html, [...ticked, ['pair:b', 'Cinema']]);
    const undone = await adjust(linked, [
      ...keysOf(linked, () => true),
      ['pair:b', 'Cinema'],
      ['unlink', 'b'],
    ]);

    expect(boxesOf(linked)).toStrictEqual({ 'link|a': true, 'link|b': true });
    expect(linked).toContain('data-row="to_tricount:b"');
    expect(linked).toContain('data-row="to_actual:Cinema"');
    expect(linked).toContain('Linked to “CARD X0000”');
    expect(linked).toContain('Linked to “Cinema”');
    expect(boxesOf(undone)).toStrictEqual(boxesOf(html));
  });

  it('links again what was separated', async () => {
    const separated = await adjust(await open(), [['separate', 'a|Bakery']]);
    const linked = await adjust(separated, [
      ['separated', 'a|Bakery'],
      ['pair:a', 'Bakery'],
    ]);

    expect(boxesOf(linked)).toHaveProperty(['link|a'], true);
    expect(boxesOf(linked)).not.toHaveProperty(['actual|Bakery']);
  });

  it('does not tick a probable duplicate', async () => {
    const day = daysBefore(DAY, 15);
    synchronizer.entries.push(anEntryOfMine('Restaurant', 1600, { total: 3000, day }));
    const html = await open();

    expect(boxesOf(html)).toHaveProperty(['tricount|b'], false);
    expect(html).toContain('Looks like “Restaurant”');
  });

  it('ticks the box again once the doubt is settled', async () => {
    synchronizer.entries.push(anEntry('Bread', -500));
    synchronizer.lines.push(aLine('d', -550, { payee: 'Baker' }));
    const html = await open();
    const ticked = keysOf(html, (key) => !key.includes('Bread'));
    const settled = await adjust(html, [...ticked, ['pair:d', 'Cinema']]);

    expect(boxesOf(html)).toHaveProperty(['actual|Bread'], false);
    expect(boxesOf(settled)).toHaveProperty(['actual|Bread'], true);
  });

  it('says what it is doing before it has read anything', async () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    synchronizer.whileReading = async () => promise;
    const { body } = await app.request(HOME);
    const chunks = body?.pipeThrough(new TextDecoderStream()).getReader();
    const first = await chunks?.read();
    resolve(null);
    const second = await chunks?.read();

    expect(first?.value).toContain('Reading Actual and Tricount');
    expect(second?.value).toContain('For you to settle');
  });

  it('explains an error', async () => {
    const html = await open();
    synchronizer.error = new SyncError('tricount_429');
    const response = await submit(html, [['action', 'apply']]);

    expect(response.status).toBe(502);
    await expect(response.text()).resolves.toContain('Wait at least ten minutes');
    await expect(open()).resolves.toContain('Wait at least ten minutes');
  });

  it('logs an unexpected error without showing it', async () => {
    const log = vi.spyOn(console, 'error').mockReturnValue();
    const html = await open();
    synchronizer.error = new Error('some detail');
    const response = await submit(html, [['action', 'apply']]);
    const pages = [await response.text(), await open()].join('\n');

    expect(response.status).toBe(500);
    expect(pages.match(/Unexpected error/gu)).toHaveLength(2);
    expect(pages).not.toContain('some detail');
    expect(log).toHaveBeenCalledWith(synchronizer.error);
  });

  it('escapes labels', async () => {
    synchronizer.entries = [anEntry('<script>alert(1)</script>', -200)];
    const html = await open();

    expect(html).toContain('&lt;script&gt;alert(1)');
    expect(html).not.toContain('<script>alert(1)');
  });

  it('tells apart the gap that precedes the start date', async () => {
    synchronizer.lines = [aLine('old', 500, { day: '2026-01-10' })];
    synchronizer.actualBalance = 500;

    await expect(open()).resolves.toContain('Another gap of +€5.00 comes from before Nov 20, 2026');
    await expect(open('?since=2026-01-01')).resolves.not.toContain('Another gap');
  });

  it('obeys the start date of the address', async () => {
    await expect(open('?since=2027-01-01').then(boxesOf)).resolves.toStrictEqual({});
  });

  it('accepts after a restart a form opened before it', async () => {
    const html = await open();
    app = createApp(synchronizer, SETTINGS);
    const response = await submit(html, [['action', 'apply']]);

    expect(response.status).toBe(303);
  });

  it.each([{ actualPassword: 'another' }, { tricountToken: 'tOTHER' }])(
    'refuses a form opened with other secrets: %o',
    async (changed) => {
      const html = await open();
      app = createApp(synchronizer, { ...SETTINGS, ...changed });
      const response = await submit(html, [['action', 'apply']]);

      expect(response.status).toBe(403);
    },
  );

  describe('without a password', () => {
    it('refuses a form that comes from elsewhere', async () => {
      const body = new URLSearchParams([['action', 'apply']]);
      const response = await app.request(HOME, { method: 'POST', body });

      expect(response.status).toBe(403);
      expect(synchronizer.applied).toStrictEqual([]);
    });

    it('refuses another host name', async () => {
      const response = await app.request('http://malicious.example/');

      expect(response.status).toBe(400);
    });
  });

  describe('with a password', () => {
    const settings = { ...SETTINGS, appPassword: PASSWORD };

    beforeEach(() => {
      app = createApp(synchronizer, settings);
    });

    it.each<{ name: string; headers: HeadersInit }>([
      { name: 'no credentials', headers: {} },
      { name: 'an empty password', headers: basic('') },
      { name: 'a wrong password', headers: basic('wrong password') },
      { name: 'the password as a name', headers: basic('', PASSWORD) },
    ])('is closed to $name', async ({ headers }) => {
      const responses = await Promise.all(
        ['GET', 'POST'].map(async (method) => app.request(HOME, { method, headers })),
      );

      expect(responses.map(({ status }) => status)).toStrictEqual([401, 401]);
      expect(responses.every((response) => response.headers.has('WWW-Authenticate'))).toBe(true);
    });

    it('opens with the password under any host name', async () => {
      const headers = basic(PASSWORD);
      const response = await app.request('https://sync.example/', { headers });

      expect(response.status).toBe(200);
    });

    it('leaves the health check open', async () => {
      const response = await app.request(`${HOME}health`);

      await expect(response.text()).resolves.toBe('ok');
    });
  });
});
