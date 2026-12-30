/** The HTML of the review page. `html` escapes every value it receives. */

import { html } from 'hono/html';

import type { Translator } from '../../i18n/translator.ts';
import type { Day } from '../../planning/operations.ts';
import { isEmpty } from '../../planning/plan.ts';
import type { Decisions, Plan } from '../../planning/plan.ts';
import type { SyncError } from '../../sync/sync-error.ts';
import type { Snapshot } from '../../sync/synchronizer.ts';
import { hiddenField } from './fields.ts';
import type { Html } from './fields.ts';
import { GROUPS } from './review.ts';
import type { Group, HandLink, Review } from './review.ts';
import { Rows } from './rows.ts';

export interface ReviewPage {
  readonly snapshot: Snapshot;
  readonly plan: Plan;
  readonly review: Review;
  readonly decisions: Decisions;
  readonly since: Day;
  readonly summary: string | undefined;
  readonly formToken: string;
}

function pageStart(t: Translator): Html {
  return html`<!doctype html>
    <html lang="${t.language}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${t.text('title')}</title>
        <link rel="stylesheet" href="/assets/review.css" />
        <script src="/assets/review.js" defer></script>
      </head>
      <body>
        <main>
          <h1>${t.text('title')}</h1>
     `;
}

const PAGE_END = '</main></body></html>';

export async function wholePage(content: Html, t: Translator): Promise<string> {
  return `${await pageStart(t)}${await content}${PAGE_END}`;
}

/** Sends the top of the page at once, with a message that disappears when the content follows it. */
export function pageInTwoSteps(
  read: () => Promise<Html>,
  t: Translator,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const loading = html`<p class="loading" role="status">${t.text('loading')}</p>`;
  return new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode(`${await pageStart(t)}${await loading}`));
      controller.enqueue(encoder.encode(`${await read()}${PAGE_END}`));
      controller.close();
    },
  });
}

/** `summary` still tells what was written, when only the reading that follows fails. */
export function errorContent(
  error: SyncError,
  { since, summary }: { since: Day; summary?: string | undefined },
  t: Translator,
): Html {
  return html`${done(summary)}
    <p class="message error" role="alert">${t.error(error)}</p>
    <p><a href="/?since=${since}">${t.text('retry')}</a></p>`;
}

function done(summary: string | undefined): Html | '' {
  return summary === undefined ? '' : html`<p class="message" role="status">${summary}</p>`;
}

export function reviewContent(page: ReviewPage, t: Translator): Html {
  const { snapshot, plan, review, since, summary } = page;
  const isUpToDate = isEmpty(plan) && review.pending.length === 0;
  return html`<p class="muted">
      ${t.text('intro', { title: snapshot.title, member: snapshot.me })}
    </p>
    ${balances(page, t)}
    <form method="get">
      <label class="muted">
        ${t.text('since')} <input type="date" name="since" value="${since}" />
      </label>
      <button>${t.text('since.submit')}</button>
    </form>

    <form method="post" id="review">
      <!-- First button of the form: the Enter key adjusts, it never applies. -->
      <button name="action" value="adjust" hidden></button>
      ${hiddenFields(page)} ${sections(review, t)} ${resetLink(page, t)}
      ${isEmpty(plan) && summary === undefined ? '' : bar(page, t)}
      ${isUpToDate ? html`<p class="message">${t.text('up_to_date')}</p>` : ''}
    </form>`;
}

function balances({ snapshot, plan, since }: ReviewPage, t: Translator): Html {
  const { actualBalance, tricountBalance, anomalies } = snapshot;
  const start = t.day(since);
  const amounts = [
    [t.text('balance.actual'), actualBalance],
    [t.text('balance.tricount'), tricountBalance],
    [t.text('balance.gap', { day: start }), actualBalance - tricountBalance - plan.olderGap],
  ] as const;
  return html`<div class="balances">
      ${amounts.map(
        ([name, amount]) => html`<p class="muted">${name} <b>${t.signed(amount)}</b></p>`,
      )}
    </div>
    ${
      plan.olderGap === 0
        ? ''
        : html`<p class="muted">
            ${t.text('balance.older', { day: start, gap: t.signed(plan.olderGap) })}
          </p>`
    }
    ${anomalies.map(({ label, day, gap }) => {
      const text = t.text('anomaly', { label, day: t.day(day), gap: t.money(gap) });
      return html`<p class="warning">${text}</p>`;
    })}`;
}

/** Carries the decisions from one request to the next. */
function hiddenFields({ decisions, since, formToken }: ReviewPage): Html {
  return html`${hiddenField('form_token', formToken)} ${hiddenField('since', since)}
  ${[...decisions.separated].map((couple) => hiddenField('separated', couple))}
  ${[...decisions.answers].map(([ref, answer]) => hiddenField(`answer:${ref}`, answer))}
  ${[...decisions.pairs].map(([line, entry]) => hiddenField(`pair:${line}`, entry))}`;
}

function hasChosen({ answers, pairs, separated }: Decisions): boolean {
  return answers.size + pairs.size + separated.size > 0;
}

function resetLink({ decisions, since }: ReviewPage, t: Translator): Html | '' {
  return hasChosen(decisions)
    ? html`<p class="muted reset"><a href="/?since=${since}">${t.text('reset')}</a></p>`
    : '';
}

/** A linked row stays in its section, but no longer belongs to it. */
function count(rows: readonly { readonly link: HandLink | undefined }[]): number {
  return rows.filter(({ link }) => link === undefined).length;
}

function sections(review: Review, t: Translator): Html {
  const rows = new Rows(t);
  const identical = review.identical.map((row) => rows.link(row));
  const toTricount = review.toTricount.map((row) => rows.tricountCreation(row));
  const toActual = review.toActual.map((row) => rows.actualCreation(row));
  const updates = review.updates.map((row) => rows.update(row));
  const pending = review.pending.map((row) => rows.pending(row));
  return html`${section('identical', identical, identical.length, t, 'links')}
  ${section('to_tricount', toTricount, count(review.toTricount), t, 'to_tricount')}
  ${section('to_actual', toActual, count(review.toActual), t, 'to_actual')}
  ${section('updates', updates, updates.length, t, 'updates')}
  ${section('pending', pending, count(review.pending), t)}`;
}

function section(
  name: 'identical' | 'to_tricount' | 'to_actual' | 'updates' | 'pending',
  rows: readonly Html[],
  total: number,
  t: Translator,
  group?: Group,
): Html | '' {
  if (rows.length === 0) {
    return '';
  }
  const title = t.text(`section.${name}`);
  const tickAll = t.text('tick_all', { section: title });
  return html`<section>
    ${
      group === undefined
        ? ''
        : html`<input type="checkbox" data-tick-all="${group}" aria-label="${tickAll}" />`
    }
    <details open data-section="${name}">
      <summary><h2>${title} (${total})</h2></summary>
      <p class="muted help">${t.text(`section.${name}.help`)}</p>
      ${rows}
    </details>
  </section>`;
}

/** Always in sight, wherever the page is scrolled: hence what was done, too. */
function bar({ plan, summary, decisions }: ReviewPage, t: Translator): Html {
  const isUnsaved = !isEmpty(plan) && hasChosen(decisions);
  return html`<div class="bar">
    ${done(summary)}
    ${isUnsaved ? html`<p class="message unsaved" role="status">${t.text('unsaved')}</p>` : ''}
    ${isEmpty(plan) ? '' : confirmation(t)}
  </div>`;
}

function confirmation(t: Translator): Html {
  return html`<div>
    <p class="muted counts" aria-live="polite">
      ${GROUPS.map(
        (group) => html`<span data-count="${group}">${t.text(`ticked.${group}`)} <b></b></span>`,
      )}
      <span data-count-nothing hidden>${t.text('ticked.nothing')}</span>
    </p>
    <p class="loading" role="status" data-applying hidden>${t.text('applying')}</p>
    <button name="action" value="apply">${t.text('apply')}</button>
  </div>`;
}
