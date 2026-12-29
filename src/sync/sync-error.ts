import type { MessageKey } from '../i18n/messages.ts';

type ErrorCode = MessageKey extends infer Key
  ? Key extends `error.${infer Code}`
    ? Code
    : never
  : never;

/**
 * A failure the user is meant to read, translated from `code` at the edge (`error.<code>` in i18n/).
 *
 * It must never carry the sharing token nor a password: `params` end up on screen and in logs.
 */
export class SyncError extends Error {
  override readonly name = 'SyncError';
  readonly code: ErrorCode;
  readonly params: Readonly<Record<string, string | number>>;

  constructor(code: ErrorCode, params: Readonly<Record<string, string | number>> = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}
