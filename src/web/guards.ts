/** Who may use the page, and what a browser may do with it. */

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import type { MiddlewareHandler } from 'hono';
import { basicAuth } from 'hono/basic-auth';

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; form-action 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'",
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

function digest(key: string, text: string): Buffer {
  return createHmac('sha256', key).update(text).digest();
}

/** Compares without telling, by the time it takes, how much of the secret was right. */
export function isSame(given: string, expected: string): boolean {
  const key = randomUUID();
  return timingSafeEqual(digest(key, given), digest(key, expected));
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    c.header(name, value);
  }
};

/** Without a password, only this machine may ask, and by its own name: it stops DNS rebinding. */
export function accessGuard(password: string | undefined): MiddlewareHandler {
  if (password === undefined) {
    return async (c, next) =>
      LOCAL_NAMES.has(new URL(c.req.url).hostname) ? next() : c.text('Unknown host', 400);
  }
  return basicAuth({
    realm: 'actual-tricount-sync',
    verifyUser: (_name, given) => isSame(given, password),
  });
}

/**
 * Stops another site from posting the form. Derived from secrets that only the owner has, so that a
 * page left open survives a restart: a server that sleeps when idle restarts often.
 */
export function createFormToken(...secrets: string[]): string {
  return digest(JSON.stringify(secrets), 'form').toString('hex');
}
