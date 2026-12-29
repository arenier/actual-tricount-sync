import { describe, expect, it } from 'vitest';

import type { Reason } from '../planning/plan.ts';
import { MESSAGES } from './messages.ts';
import { Translator } from './translator.ts';

function parametersOf(text: string): string[] {
  return [...new Set(text.match(/\{\w+\}/gu))].toSorted((a, b) => a.localeCompare(b));
}

describe('MESSAGES', () => {
  it('hold the same keys and parameters in every language', () => {
    const [english, french] = [MESSAGES.en, MESSAGES.fr].map((messages) =>
      Object.entries(messages).map(([key, text]) => [key, parametersOf(text)]),
    );

    expect(french).toStrictEqual(english);
  });
});

describe('Translator', () => {
  it('gives a plus sign to a gain only', () => {
    const t = new Translator('en', 'EUR');

    expect([t.signed(300), t.signed(0)]).toStrictEqual(['+€3.00', '€0.00']);
  });

  it.each([
    { language: 'fr', amount: '−1\u202F234,50\u00A0€', day: '2 déc. 2026' },
    { language: 'en', amount: '−€1,234.50', day: 'Dec 2, 2026' },
  ] as const)('writes amounts and days in "$language"', ({ language, amount, day }) => {
    const t = new Translator(language, 'EUR');

    expect(t.signed(-123_450)).toBe(amount);
    expect(t.day('2026-12-02')).toBe(day);
  });

  it.each<{ reason: Reason; expected: string }>([
    { reason: { code: 'amount_differs', amount: -1500 }, expected: '−€15.00' },
    {
      reason: { code: 'same_total_other_share', label: 'Pizza', day: '2026-12-06', amount: 500 },
      expected: '“Pizza” on Dec 6, 2026 has the same total in Tricount but gives +€5.00',
    },
    { reason: { code: 'unknown_answer', answer: 'Zoe' }, expected: '“Zoe”' },
  ])('says why an operation waits: $reason.code', ({ reason, expected }) => {
    expect(new Translator('en', 'EUR').reason(reason)).toContain(expected);
  });

  it('refuses to show a text whose parameter is missing', () => {
    expect(() => new Translator('en', 'EUR').text('done')).toThrow('details');
  });
});
