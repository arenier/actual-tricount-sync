import { describe, expect, it } from 'vitest';

import { readSettings } from './settings.ts';
import { SyncError } from '../sync/sync-error.ts';
import { ENVIRONMENT, TOKEN } from './testing/environment.ts';

describe('readSettings', () => {
  it('needs only the required settings', () => {
    expect(readSettings(ENVIRONMENT)).toMatchObject({
      actualUrl: 'https://actual.example',
      since: '2026-12-01',
      host: '127.0.0.1',
      port: 8765,
      actualAccount: 'Tricount',
      appPassword: undefined,
    });
  });

  it('names every missing setting at once', () => {
    expect(() => readSettings({ ...ENVIRONMENT, ACTUAL_URL: '', TRICOUNT_MEMBER: '  ' })).toThrow(
      new SyncError('settings_missing', { names: 'ACTUAL_URL, TRICOUNT_MEMBER' }),
    );
  });

  it.each([TOKEN, `https://tricount.com/${TOKEN}`, ` https://tricount.com/fr/${TOKEN}/?a=b `])(
    'accepts the sharing link or its token: "%s"',
    (link) => {
      expect(readSettings({ ...ENVIRONMENT, TRICOUNT_LINK: link }).tricountToken).toBe(TOKEN);
    },
  );

  it.each(['https://tricount.com/', 'abc', 't-x'])(
    'refuses "%s" as a link, without repeating it',
    (link) => {
      expect(() => readSettings({ ...ENVIRONMENT, TRICOUNT_LINK: link })).toThrow(
        new SyncError('invalid_link'),
      );
    },
  );

  it.each([
    { name: 'SYNC_SINCE', value: '01/12/2026' },
    { name: 'SYNC_SINCE', value: '2026-02-30' },
    { name: 'PORT', value: 'http' },
    { name: 'PORT', value: '0' },
    { name: 'TIMEZONE', value: 'Paris' },
    { name: 'CURRENCY', value: 'EURO' },
  ])('names the invalid $name "$value"', ({ name, value }) => {
    expect(() => readSettings({ ...ENVIRONMENT, [name]: value })).toThrow(
      new SyncError('invalid_setting', { name, value }),
    );
  });

  it.each(['0.0.0.0', '192.168.1.10', 'nas.local', '::'])(
    'requires a long password to listen on %s',
    (host) => {
      const open = { ...ENVIRONMENT, APP_HOST: host };

      expect(() => readSettings(open)).toThrow(new SyncError('password_required', { host }));
      expect(() => readSettings({ ...open, APP_PASSWORD: 'short' })).toThrow(
        new SyncError('password_too_short', { length: 12 }),
      );
      expect(readSettings({ ...open, APP_PASSWORD: 'long enough!' }).host).toBe(host);
    },
  );

  it.each(['localhost', '127.0.0.2', '::1'])('needs no password to listen on %s', (host) => {
    expect(readSettings({ ...ENVIRONMENT, APP_HOST: host }).host).toBe(host);
  });
});
