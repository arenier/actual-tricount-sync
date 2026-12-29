import { expect, test as base } from '@playwright/test';

import { ACTUAL_PASSWORD, CARD } from './actual.ts';
import { TOKEN } from './fake-tricount.ts';
import { Review } from './review.ts';
import { World } from './world.ts';

export const APP_PASSWORD = 'e2e-page-password';

interface Fixtures {
  readonly world: World;
  readonly review: Review;
}

export const test = base.extend<Fixtures>({
  world: async ({}, use, testInfo) => {
    const world = new World(testInfo.outputPath());
    await world.start();
    await use(world);
    const printed = await world.stop();
    // Holds for every test, whether it simulates a failure or not.
    for (const secret of [TOKEN, ACTUAL_PASSWORD, APP_PASSWORD]) {
      expect(printed.includes(secret), 'a secret shows in the output').toBe(false);
    }
    expect(JSON.stringify(world.tricount.received), 'a bank note was sent').not.toContain(CARD);
  },

  /** Fails when the page raises a JavaScript error or breaks its security policy. */
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) {
        errors.push(message.text());
      }
    });
    await use(page);
    expect(errors).toStrictEqual([]);
  },

  review: async ({ page }, use) => {
    await use(new Review(page));
  },
});

export { expect };
