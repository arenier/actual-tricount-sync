/** Configuration, read once at startup from the environment. Documented in .env.example. */

import { BlockList, isIP } from 'node:net';
import { homedir } from 'node:os';

import type { Day } from '../planning/operations.ts';
import { SyncError } from '../sync/sync-error.ts';

export const REQUIRED = [
  'ACTUAL_URL',
  'ACTUAL_PASSWORD',
  'ACTUAL_BUDGET',
  'TRICOUNT_LINK',
  'TRICOUNT_MEMBER',
  'SYNC_SINCE',
] as const;

export const DEFAULTS = {
  ACTUAL_ACCOUNT: 'Tricount',
  ACTUAL_ENCRYPTION_PASSWORD: '',
  CURRENCY: 'EUR',
  TIMEZONE: 'Europe/Paris',
  STATE_DIR: '~/.local/state/actual-tricount-sync',
  APP_HOST: '127.0.0.1',
  APP_PASSWORD: '',
  PORT: '8765',
  // The name and version the Android app reports. Tricount refuses the ones it finds too old.
  TRICOUNT_USER_AGENT: 'com.bunq.tricount.android:RELEASE:14.10.1:500004160:ANDROID:13:C',
} as const;

/** Attempts are not rate limited. */
const MIN_PASSWORD_LENGTH = 12;

export type Environment = Readonly<Record<string, string | undefined>>;

export interface Settings {
  readonly actualUrl: string;
  readonly actualPassword: string;
  readonly actualBudget: string;
  readonly actualAccount: string;
  readonly actualEncryptionPassword: string | undefined;
  readonly tricountToken: string;
  readonly tricountMember: string;
  readonly tricountUserAgent: string;
  readonly since: Day;
  readonly currency: string;
  readonly timeZone: string;
  readonly stateDir: string;
  readonly host: string;
  readonly port: number;
  readonly appPassword: string | undefined;
}

export function readSettings(environment: Environment): Settings {
  const given = (name: string) => environment[name]?.trim() ?? '';
  const missing = REQUIRED.filter((name) => given(name) === '');
  if (missing.length > 0) {
    throw new SyncError('settings_missing', { names: missing.join(', ') });
  }
  const optional = (name: keyof typeof DEFAULTS) =>
    given(name) === '' ? DEFAULTS[name] : given(name);

  const host = optional('APP_HOST');
  const appPassword = optional('APP_PASSWORD');
  if (appPassword === '' && !isLoopback(host)) {
    throw new SyncError('password_required', { host });
  }
  if (appPassword !== '' && appPassword.length < MIN_PASSWORD_LENGTH) {
    throw new SyncError('password_too_short', { length: MIN_PASSWORD_LENGTH });
  }

  return {
    actualUrl: given('ACTUAL_URL').replace(/\/+$/u, ''),
    actualPassword: given('ACTUAL_PASSWORD'),
    actualBudget: given('ACTUAL_BUDGET'),
    actualAccount: optional('ACTUAL_ACCOUNT'),
    actualEncryptionPassword: definedText(optional('ACTUAL_ENCRYPTION_PASSWORD')),
    tricountToken: readToken(given('TRICOUNT_LINK')),
    tricountMember: given('TRICOUNT_MEMBER'),
    tricountUserAgent: optional('TRICOUNT_USER_AGENT'),
    since: check('SYNC_SINCE', given('SYNC_SINCE'), isDay),
    currency: check('CURRENCY', optional('CURRENCY').toUpperCase(), isCurrency),
    timeZone: check('TIMEZONE', optional('TIMEZONE'), isTimeZone),
    stateDir: optional('STATE_DIR').replace(/^~(?=\/|$)/u, homedir()),
    host,
    port: Number(check('PORT', optional('PORT'), isPort)),
    appPassword: definedText(appPassword),
  };
}

function definedText(value: string): string | undefined {
  return value === '' ? undefined : value;
}

function check(name: string, value: string, isValid: (value: string) => boolean): string {
  if (!isValid(value)) {
    throw new SyncError('invalid_setting', { name, value });
  }
  return value;
}

/** Accepts the sharing link or its last segment alone. The error never repeats the value. */
function readToken(link: string): string {
  const token = /^(?:https?:\/\/.+\/)?(t[A-Za-z0-9]+)\/?(?:[?#].*)?$/u.exec(link)?.[1];
  if (token === undefined) {
    throw new SyncError('invalid_link');
  }
  return token;
}

function succeeds(attempt: () => unknown): boolean {
  try {
    attempt();
    return true;
  } catch {
    return false;
  }
}

export function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value) && succeeds(() => Temporal.PlainDate.from(value));
}

function isTimeZone(value: string): boolean {
  return succeeds(() => new Intl.DateTimeFormat('en', { timeZone: value }));
}

function isCurrency(value: string): boolean {
  return succeeds(() => new Intl.NumberFormat('en', { style: 'currency', currency: value }));
}

function isPort(value: string): boolean {
  return /^\d{1,5}$/u.test(value) && Number(value) > 0 && Number(value) < 65_536;
}

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function isLoopback(host: string): boolean {
  const version = isIP(host);
  return version === 0
    ? host === 'localhost'
    : LOOPBACK.check(host, version === 4 ? 'ipv4' : 'ipv6');
}
