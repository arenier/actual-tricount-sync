/** Turns codes, amounts and days into text for the user. The only place that knows a language. */

import type { Cents, Day } from '../planning/operations.ts';
import { ADVANCE } from '../planning/plan.ts';
import type { Creation, Reason } from '../planning/plan.ts';
import type { SyncError } from '../sync/sync-error.ts';
import { MESSAGES } from './messages.ts';
import type { Language, MessageKey } from './messages.ts';

type Params = Readonly<Record<string, string | number>>;

export class Translator {
  readonly language: Language;
  readonly #money: Intl.NumberFormat;
  readonly #signed: Intl.NumberFormat;
  readonly #day: Intl.DateTimeFormat;

  constructor(language: Language, currency: string) {
    this.language = language;
    this.#money = new Intl.NumberFormat(language, { style: 'currency', currency });
    this.#signed = new Intl.NumberFormat(language, {
      style: 'currency',
      currency,
      signDisplay: 'exceptZero',
    });
    this.#day = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  }

  text(key: MessageKey, params: Params = {}): string {
    return MESSAGES[this.language][key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => {
      const value = params[name];
      if (value === undefined) {
        throw new Error(`Missing parameter "${name}" for "${key}"`);
      }
      return String(value);
    });
  }

  money(amount: Cents): string {
    return this.#money.format(amount / 100).replace('-', '−');
  }

  signed(amount: Cents): string {
    return this.#signed.format(amount / 100).replace('-', '−');
  }

  day(day: Day): string {
    return this.#day.format(new Date(day));
  }

  /** The label of an operation created in Tricount: every member will read it. */
  creation({ title, purpose }: Creation): string {
    return title ?? this.text(`purpose.${purpose}`);
  }

  reason(reason: Reason): string {
    switch (reason.code) {
      case 'amount_differs': {
        return this.text('reason.amount_differs', { amount: this.signed(reason.amount) });
      }
      case 'same_total_other_share': {
        const { label, day, amount } = reason;
        const params = { label, day: this.day(day), amount: this.signed(amount) };
        return this.text('reason.same_total_other_share', params);
      }
      case 'unknown_answer': {
        return this.text('reason.unknown_answer', { answer: reason.answer });
      }
      case 'bank_operation_missing':
      case 'deleted_in_actual':
      case 'deleted_in_tricount':
      case 'not_in_tricount':
      case 'reimbursed_by_whom':
      case 'reimbursement_or_advance':
      case 'several_shares':
      case 'split_mismatch': {
        return this.text(`reason.${reason.code}`);
      }
    }
  }

  option(option: string, amount: Cents): string {
    if (option === ADVANCE) {
      return this.text('option.advance');
    }
    return this.text(amount > 0 ? 'option.reimbursement_to' : 'option.reimbursement_from', {
      name: option,
    });
  }

  error({ code, params }: SyncError): string {
    return this.text(`error.${code}`, params);
  }
}
