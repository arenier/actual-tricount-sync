/** The page, open to the network. */

import { APP_PASSWORD, expect, test } from '../support/fixtures.ts';

test.use({ httpCredentials: { username: 'me', password: APP_PASSWORD } });

test('a password protects the whole journey', async ({ world, page, review }) => {
  await world.seed({
    type: 'split',
    date: '2026-12-03',
    name: 'Supermarket',
    amount: -5104,
    share: 2552,
  });
  const url = await world.serve({ APP_HOST: '0.0.0.0', APP_PASSWORD });
  const stranger = await fetch(url);
  expect(stranger.status).toBe(401);

  await page.goto(url);
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  expect(world.tricount.received).toHaveLength(1);
});
