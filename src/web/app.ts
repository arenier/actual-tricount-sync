/** The routes of the review page: shows the plan, lets the user adjust it, then applies it. */

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { Hono } from 'hono';
import type { Context } from 'hono';

import { isLanguage } from '../i18n/messages.ts';
import { Translator } from '../i18n/translator.ts';
import type { Day } from '../planning/operations.ts';
import { keysOf, NO_DECISIONS } from '../planning/plan.ts';
import type { Decisions } from '../planning/plan.ts';
import { makePlan } from '../planning/planner.ts';
import { isDay } from '../settings/settings.ts';
import type { Settings } from '../settings/settings.ts';
import { SyncError } from '../sync/sync-error.ts';
import type { Synchronization } from '../sync/synchronizer.ts';
import { accessGuard, createFormToken, isSame, securityHeaders } from './guards.ts';
import { errorPage, reviewPage } from './review/page.ts';
import { readDecisions, summarize, toReview } from './review/review.ts';
import type { FormState } from './review/review.ts';

const ASSETS = { 'review.css': 'text/css', 'review.js': 'text/javascript' };

type AppSettings = Pick<Settings, 'appPassword' | 'currency' | 'since'>;

/** What a request asks to see. */
interface View {
  readonly since: Day;
  readonly decisions: Decisions;
  readonly form: FormState;
  readonly summary?: string | undefined;
  readonly reuse?: boolean;
}

function translatorFor(c: Context, currency: string): Translator {
  const accepted = (c.req.header('Accept-Language') ?? '').split(',');
  const languages = accepted.map((range) => range.trim().slice(0, 2).toLowerCase());
  return new Translator(languages.find((language) => isLanguage(language)) ?? 'en', currency);
}

export function createApp(synchronizer: Synchronization, settings: AppSettings): Hono {
  const pages = new ReviewRoutes(synchronizer, settings);
  const app = new Hono();
  app.use(securityHeaders);
  app.get('/health', (c) => c.text('ok'));
  app.use(accessGuard(settings.appPassword));
  app.get('/', async (c) => pages.open(c));
  app.post('/', async (c) => pages.submit(c));
  for (const [name, type] of Object.entries(ASSETS)) {
    const file = new URL(`assets/${name}`, import.meta.url);
    app.get(`/assets/${name}`, async (c) =>
      c.body(await readFile(file, 'utf8'), 200, { 'Content-Type': type }),
    );
  }
  return app;
}

class ReviewRoutes {
  readonly #synchronizer: Synchronization;
  readonly #settings: AppSettings;
  readonly #formToken: string;
  /** What was done, shown once after the redirection. */
  readonly #summaries = new Map<string, string>();

  constructor(synchronizer: Synchronization, settings: AppSettings) {
    this.#synchronizer = synchronizer;
    this.#settings = settings;
    this.#formToken = createFormToken(settings.appPassword);
  }

  async open(c: Context): Promise<Response> {
    const query = new URL(c.req.url).searchParams;
    const since = this.#sinceIn(query);
    const done = query.get('done') ?? '';
    const summary = this.#summaries.get(done);
    this.#summaries.delete(done);
    const form = { shown: new Set<string>(), ticked: new Set<string>() };
    return this.#orErrorPage(c, since, async () =>
      this.#show(c, { since, decisions: NO_DECISIONS, form, summary }),
    );
  }

  async submit(c: Context): Promise<Response> {
    const form = new URLSearchParams(await c.req.text());
    if (!isSame(form.get('form_token') ?? '', this.#formToken)) {
      return c.text('Unknown form', 403);
    }
    const since = this.#sinceIn(form);
    const decisions = readDecisions(form);
    const ticked = new Set(form.getAll('key'));
    if (form.get('action') === 'apply') {
      return this.#orErrorPage(c, since, async () => this.#apply(c, since, decisions, ticked));
    }
    const shown = new Set(form.getAll('shown'));
    return this.#orErrorPage(c, since, async () =>
      this.#show(c, { since, decisions, form: { shown, ticked }, reuse: true }),
    );
  }

  async #show(c: Context, { since, decisions, form, summary, reuse }: View): Promise<Response> {
    const snapshot = await this.#synchronizer.read({ reuse: reuse === true });
    const plan = makePlan(snapshot, since, decisions);
    const review = toReview(plan, decisions, form);
    const page = { snapshot, plan, review, decisions, since, summary, formToken: this.#formToken };
    return c.html(reviewPage(page, translatorFor(c, this.#settings.currency)));
  }

  async #apply(
    c: Context,
    since: Day,
    decisions: Decisions,
    ticked: ReadonlySet<string>,
  ): Promise<Response> {
    const translator = translatorFor(c, this.#settings.currency);
    const done = await this.#synchronizer.apply({ since, decisions, translator, keys: ticked });
    const id = randomUUID();
    const dropped = ticked.difference(keysOf(done)).size;
    this.#summaries.set(id, summarize(done, dropped, translator));
    // Redirecting: reloading the page does not send the form again.
    return c.redirect(`/?${new URLSearchParams({ since, done: id }).toString()}`, 303);
  }

  async #orErrorPage(c: Context, since: Day, work: () => Promise<Response>): Promise<Response> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof SyncError) {
        const t = translatorFor(c, this.#settings.currency);
        return c.html(errorPage(error, since, t), 502);
      }
      throw error;
    }
  }

  #sinceIn(source: URLSearchParams): Day {
    const since = source.get('since') ?? '';
    return isDay(since) ? since : this.#settings.since;
  }
}
