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
  await review.expectTicked('To create in Tricount: 1');

  const writing = Promise.withResolvers<null>();
  world.tricount.whileCreating = async () => {
    await writing.promise;
  };
  // Watched from inside the page: Playwright cannot look at it while a form is on its way.
  const isWriting = page.waitForFunction(() =>
    document.querySelector('[data-applying]')?.checkVisibility(),
  );
  const confirmed = review.confirm();
  await isWriting;
  writing.resolve(null);
  await confirmed;
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  // One wait is enough: the page never went back to reading.
  await expect(message).toHaveCount(0);
});

test('does not read Tricount again after writing to Actual only', async ({
  world,
  page,
  review,
}) => {
  await world.seed();
  world.tricount.add({
    label: 'Pizza',
    amount: '-30',
    payer: 'Léa',
    shares: { Alex: '-15', Léa: '-15' },
    day: '2026-12-06',
  });
  let readings = 0;
  world.tricount.whileReading = async () => {
    readings += 1;
  };
  await page.goto(await world.serve());
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  // To show the page, then to check it just before writing.
  expect(readings).toBe(2);
});
