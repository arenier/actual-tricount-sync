import en from './en.json' with { type: 'json' };
import fr from './fr.json' with { type: 'json' };

export type MessageKey = keyof typeof en;

export const MESSAGES = { en, fr } satisfies Record<string, Record<MessageKey, string>>;
export type Language = keyof typeof MESSAGES;

export function isLanguage(value: string): value is Language {
  return Object.hasOwn(MESSAGES, value);
}
