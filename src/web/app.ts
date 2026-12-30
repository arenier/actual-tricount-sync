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
import type { Html } from './review/fields.ts';
import { errorContent, pageInTwoSteps, reviewContent, wholePage } from './review/page.ts';
import { readDecisions, summarize, toReview } from './review/review.ts';
import type { FormState } from './review/review.ts';

const ASSETS = { 'review.css': 'text/css', 'review.js': 'text/javascript' };

type AppSettings = Pick<
  Settings,
  'actualPassword' | 'appPassword' | 'currency' | 'since' | 'tricountToken'
>;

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

interface Failure {
  readonly content: Html;
  readonly status: 500 | 502;
}

function explain(error: unknown, view: Pick<View, 'since' | 'summary'>, t: Translator): Failure {
  if (error instanceof SyncError) {
    return { content: errorContent(error, view, t), status: 502 };
  }
  console.error(error);
  return { content: errorContent(new SyncError('unexpected'), view, t), status: 500 };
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
    this.#formToken = createFormToken(settings.actualPassword, settings.tricountToken);
  }

  async open(c: Context): Promise<Response> {
    const query = new URL(c.req.url).searchParams;
    const since = this.#sinceIn(query);
    const done = query.get('done') ?? '';
    const summary = this.#summaries.get(done);
    this.#summaries.delete(done);
    const form = { shown: new Set<string>(), ticked: new Set<string>() };
    const view = { since, decisions: NO_DECISIONS, form, summary };
    const t = translatorFor(c, this.#settings.currency);
    if (summary !== undefined) {
      // Until this answer, the browser keeps the page that says it is writing.
      return this.#answer(c, { ...view, reuse: true }, t);
    }
    // The status is sent before the outcome is known: only the page tells an error.
    const read = async () => {
      try {
        return await this.#show(view, t);
      } catch (error) {
        return explain(error, view, t).content;
      }
    };
    return c.body(pageInTwoSteps(read, t), 200, { 'Content-Type': 'text/html; charset=UTF-8' });
  }

  async submit(c: Context): Promise<Response> {
    const form = new URLSearchParams(await c.req.text());
    if (!isSame(form.get('form_token') ?? '', this.#formToken)) {
      return c.text('Unknown form', 403);
    }
    const since = this.#sinceIn(form);
    const decisions = readDecisions(form);
    const ticked = new Set(form.getAll('key'));
    const t = translatorFor(c, this.#settings.currency);
    try {
      if (form.get('action') === 'apply') {
        const done = await this.#apply(since, decisions, ticked, t);
        // Redirecting: reloading the page does not send the form again.
        return c.redirect(`/?${new URLSearchParams({ since, done }).toString()}`, 303);
      }
      const shown = new Set(form.getAll('shown'));
      return await this.#answer(c, { since, decisions, form: { shown, ticked }, reuse: true }, t);
    } catch (error) {
      const { content, status } = explain(error, { since }, t);
      return c.html(wholePage(content, t), status);
    }
  }

  /** The page in one piece, once everything is known. */
  async #answer(c: Context, view: View, t: Translator): Promise<Response> {
    try {
      return await c.html(wholePage(await this.#show(view, t), t));
    } catch (error) {
      const { content, status } = explain(error, view, t);
      return c.html(wholePage(content, t), status);
    }
  }

  async #show({ since, decisions, form, summary, reuse }: View, t: Translator): Promise<Html> {
    const snapshot = await this.#synchronizer.read({ reuse: reuse === true });
    const plan = makePlan(snapshot, since, decisions);
    const before = makePlan(snapshot, since, { ...decisions, pairs: NO_DECISIONS.pairs });
    const review = toReview({ plan, before }, decisions, form);
    const formToken = this.#formToken;
    return reviewContent({ snapshot, plan, review, decisions, since, summary, formToken }, t);
  }

  /** Returns the id of the summary to show. */
  async #apply(
    since: Day,
    decisions: Decisions,
    ticked: ReadonlySet<string>,
    translator: Translator,
  ): Promise<string> {
    const done = await this.#synchronizer.apply({ since, decisions, translator, keys: ticked });
    const id = randomUUID();
    const dropped = ticked.difference(keysOf(done)).size;
    this.#summaries.set(id, summarize(done, dropped, translator));
    return id;
  }

  #sinceIn(source: URLSearchParams): Day {
    const since = source.get('since') ?? '';
    return isDay(since) ? since : this.#settings.since;
  }
}
