/** One row of the review page, for each kind of action. */

import { html } from 'hono/html';

import type { Translator } from '../../i18n/translator.ts';
import { refOf } from '../../planning/operations.ts';
import type { Cents, Entry, Operation } from '../../planning/operations.ts';
import type { Creation } from '../../planning/plan.ts';
import { hiddenField, menu } from './fields.ts';
import type { Html } from './fields.ts';
import type {
  ActualCreationRow,
  Box,
  Group,
  LinkRow,
  PendingRow,
  TricountCreationRow,
  UpdateRow,
} from './review.ts';

export class Rows {
  readonly #t: Translator;

  constructor(t: Translator) {
    this.#t = t;
  }

  link({ box, line, entry, hasUnrelatedNames }: LinkRow): Html {
    const t = this.#t;
    const how = line.isTransfer || line.isLocked ? 'by_hand' : 'corrected';
    return html`<div class="row" data-row="identical:${line.id}">
      ${this.#box(box, 'links', this.#label(line))}
      <div class="body">
        <div class="sides">
          <div>
            <span class="side">Actual</span><br />${this.#label(line)}<br />
            <span class="muted">${t.day(line.day)}</span>
          </div>
          <div>
            <span class="side">Tricount</span><br />${this.#label(entry)}<br />
            <span class="muted">${this.#entryDetails(entry)}</span>
          </div>
        </div>
        ${hasUnrelatedNames ? this.warning(t.text('unrelated_names')) : ''}
        ${
          line.amount === entry.amount
            ? ''
            : this.warning(t.text(`amount_differs.${how}`, { amount: t.signed(entry.amount) }))
        }
      </div>
      ${this.#amount(line.amount)}
      <div class="tools">
        <button name="separate" value="${line.id}|${entry.id}">${t.text('separate')}</button>
      </div>
    </div>`;
  }

  tricountCreation({ box, creation, lookalike, candidates }: TricountCreationRow): Html {
    const t = this.#t;
    const { line, payee, shares, kind } = creation;
    const receivers = [...shares].map(([name, share]) => `${name} ${t.money(share)}`).join(', ');
    return html`<div class="row" data-row="to_tricount:${line.id}">
      ${this.#box(box, 'to_tricount', t.creation(creation))}
      <div class="body">
        ${t.creation(creation)}<br />
        <span class="muted">
          ${t.day(line.day)}, ${this.#paid(creation)}<br />
          ${t.text(kind === 'reimbursement' ? 'received_by' : 'shares')} ${receivers}
        </span>
        ${
          line.label === '' || line.label === payee
            ? ''
            : html`<br /><span class="muted">${t.text('in_actual', { label: line.label })}</span>`
        }
        ${this.#lookalike(lookalike)}
      </div>
      ${this.#amount(line.amount)}
      <div class="tools">
        ${this.#linkMenu(`pair:${line.id}`, candidates, t.text('link.existing'))}
      </div>
    </div>`;
  }

  actualCreation({ box, entry, lookalike, candidates }: ActualCreationRow): Html {
    return html`<div class="row" data-row="to_actual:${entry.id}">
      ${this.#box(box, 'to_actual', this.#label(entry))}
      <div class="body">
        ${this.#label(entry)}<br /><span class="muted">${this.#entryDetails(entry)}</span>
        ${this.#lookalike(lookalike)}
      </div>
      ${this.#amount(entry.amount)}
      <div class="tools">
        ${this.#linkMenu(`pair_entry:${entry.id}`, candidates, this.#t.text('link.existing'))}
      </div>
    </div>`;
  }

  update({ box, line, entry }: UpdateRow): Html {
    const t = this.#t;
    const change = entry ? t.text('was', { amount: t.signed(line.amount) }) : t.text('deleted');
    return html`<div class="row" data-row="updates:${line.id}">
      ${this.#box(box, 'updates', this.#label(line))}
      <div class="body">
        ${this.#label(line)}<br /><span class="muted">${t.day(line.day)}, ${change}</span>
      </div>
      ${this.#amount((entry ?? line).amount)}
    </div>`;
  }

  pending({ subject, reason, options, candidates }: PendingRow): Html {
    const t = this.#t;
    const isLine = subject.side === 'actual';
    return html`<div class="row" data-row="pending:${subject.id}">
      <div class="body">
        <span class="side">${isLine ? 'Actual' : 'Tricount'}</span
        ><br />${this.#label(subject)}<br />
        <span class="muted">${t.day(subject.day)} · ${t.reason(reason)}</span>
      </div>
      ${this.#amount(subject.amount)}
      <div class="tools">
        ${
          isLine && options.length > 0
            ? menu(
                `answer:${refOf(subject)}`,
                t.text('answer'),
                options.map((option) => [option, t.option(option, subject.amount)]),
              )
            : ''
        }
        ${this.#linkMenu(`${isLine ? 'pair' : 'pair_entry'}:${subject.id}`, candidates, t.text('link'))}
      </div>
    </div>`;
  }

  #box({ key, isTicked, isRemembered }: Box, group: Group, name: string): Html {
    const label = this.#t.text('tick', { label: name });
    return html`${isRemembered ? hiddenField('shown', key) : ''}
      <input
        type="checkbox"
        name="key"
        value="${key}"
        data-group="${group}"
        aria-label="${label}"
        ${isTicked ? 'checked' : ''}
      />`;
  }

  #linkMenu(field: string, candidates: readonly Operation[], text: string): Html | '' {
    const t = this.#t;
    return candidates.length === 0
      ? ''
      : menu(
          field,
          text,
          candidates.map((other) => [
            other.id,
            `${t.day(other.day)} · ${t.signed(other.amount)} · ${this.#label(other).slice(0, 40)}`,
          ]),
        );
  }

  #lookalike(other: Operation | undefined): Html | '' {
    const t = this.#t;
    return other === undefined
      ? ''
      : this.warning(t.text('lookalike', { label: this.#label(other), day: t.day(other.day) }));
  }

  #entryDetails(entry: Entry): string {
    return `${this.#t.day(entry.day)}, ${this.#paid(entry)}`;
  }

  #paid({ kind, total, payer }: Pick<Creation, 'kind' | 'total' | 'payer'>): string {
    const t = this.#t;
    return t.text('paid', { kind: t.text(`kind.${kind}`), total: t.money(total), payer });
  }

  #label({ label }: Operation): string {
    return label === '' ? this.#t.text('purpose.untitled') : label;
  }

  #amount(amount: Cents): Html {
    return html`<span class="amount ${amount > 0 ? 'positive' : ''}"
      >${this.#t.signed(amount)}</span
    >`;
  }

  warning(text: string): Html {
    return html`<p class="warning">${text}</p>`;
  }
}
