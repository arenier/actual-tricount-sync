/** What the page says while the user waits. */

import { expect, test } from '../support/fixtures.ts';
import { TO_TRICOUNT } from '../support/review.ts';

test('says that it is reading, then writing', async ({ world, page, review }) => {
  await world.seed({
    type: 'split',
    date: '2026-12-04',
    name: 'Bookshop',
    amount: -2400,
    share: 1200,
  });
  const reading = Promise.withResolvers<null>();
  world.tricount.whileReading = async () => {
    await reading.promise;
  };
  await page.goto(await world.serve(), { waitUntil: 'commit' });
  const message = page.getByText('Reading Actual and Tricount');
  await expect(message).toBeVisible();
  reading.resolve(null);
  await review.expectRows({ [TO_TRICOUNT]: 1 });
  await expect(message).toBeHidden();

  const writing = Promise.withResolvers<null>();
  world.tricount.whileCreating = async () => {
    await writing.promise;
  };
  // The click lasts until the answer comes.
  const confirmed = review.confirm();
  await expect(page.getByText('Writing to Actual and Tricount')).toBeVisible();
  writing.resolve(null);
  await confirmed;
  await expect(page.getByText('Everything is up to date')).toBeVisible();
});
