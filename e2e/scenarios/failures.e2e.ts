/** What goes wrong during a sync. */

import { linksOf } from '../support/actual.ts';
import { TOKEN } from '../support/fake-tricount.ts';
import { expect, test } from '../support/fixtures.ts';
import { IDENTICAL, TO_ACTUAL, TO_TRICOUNT } from '../support/review.ts';

const PIZZA = {
  label: 'Pizza',
  amount: '-30',
  payer: 'Léa',
  shares: { Alex: '-15', Léa: '-15' },
  day: '2026-12-06',
};

test('an amount changed during the review is skipped', async ({ world, page, review }) => {
  await world.seed();
  world.tricount.add(PIZZA);
  await page.goto(await world.serve());
  await review.expectRows({ [TO_ACTUAL]: 1 });
  world.tricount.change('Pizza', { amount: '-40', shares: { Alex: '-20', Léa: '-20' } });
  await review.confirm();

  await expect(page.getByRole('status')).toContainText('the data changed in the meantime');
  expect(await world.read()).toMatchObject({ lines: [] });
  await expect(review.row(TO_ACTUAL, 'Pizza')).toContainText('20.00');
});

test('a failure between both writes creates no duplicate', async ({ world, page, review }) => {
  await world.seed(
    { type: 'split', date: '2026-12-03', name: 'Supermarket', amount: -5104, share: 2552 },
    { type: 'split', date: '2026-12-04', name: 'Bookshop', amount: -1000, share: 500 },
  );
  const url = await world.serve();
  await page.goto(url);
  world.tricount.failsAfterWriting = true;
  await review.confirm();
  await expect(page.getByRole('alert')).toContainText('The Tricount API answered 500');
  // Created there, unknown to Actual.
  expect(world.tricount.operations).toHaveLength(1);
  expect([...linksOf(await world.read()).keys()]).toStrictEqual([undefined]);

  world.tricount.failsAfterWriting = false;
  await page.goto(url);
  await review.expectRows({ [IDENTICAL]: 1, [TO_TRICOUNT]: 1 });
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  expect(world.tricount.operations.map(({ label }) => label)).toStrictEqual([
    'Supermarket',
    'Bookshop',
  ]);
  expect(new Set(linksOf(await world.read()).keys())).toStrictEqual(
    new Set(world.tricount.operations.map(({ uuid }) => `tricount:${uuid}`)),
  );
});

test('Actual stopping halfway is reported, then caught up', async ({ world, page, review }) => {
  await world.seed({
    type: 'split',
    date: '2026-12-03',
    name: 'Supermarket',
    amount: -5104,
    share: 2552,
  });
  const url = await world.serve();
  await page.goto(url);
  world.tricount.whileCreating = async () => world.stopActual();
  await review.confirm();
  await expect(page.getByRole('alert')).toContainText('Actual cannot be reached');
  // The failure of the sync itself: a success would have led to another address.
  await expect(page).toHaveURL(url);
  expect(world.tricount.operations).toHaveLength(1);

  await world.startActual();
  await page.goto(url);
  await review.expectRows({ [IDENTICAL]: 1, [TO_TRICOUNT]: 0 });
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  expect(world.tricount.operations).toHaveLength(1);
});

test('Tricount refusing to be read after writing does not hide what was written', async ({
  world,
  page,
  review,
}) => {
  await world.seed({
    type: 'split',
    date: '2026-12-03',
    name: 'Supermarket',
    amount: -5104,
    share: 2552,
  });
  await page.goto(await world.serve());
  world.tricount.whileReading = async () => {
    world.tricount.isBlocked = world.tricount.operations.length > 0;
  };
  await review.confirm();
  await expect(page.getByRole('status')).toContainText('Done. Created in Tricount: 1');
  await expect(page.getByRole('alert')).toContainText('Wait at least ten minutes');
});

test('the page recovers once Tricount answers again', async ({ world, page, review }) => {
  await world.seed();
  world.tricount.add(PIZZA);
  world.tricount.isBlocked = true;
  await page.goto(await world.serve());
  await expect(page.getByRole('alert')).toContainText('Wait at least ten minutes');
  expect(await page.content()).not.toContain(TOKEN);

  world.tricount.isBlocked = false;
  await page.getByRole('link', { name: 'Try again' }).click();
  await review.expectRows({ [TO_ACTUAL]: 1 });
});

test('the Tricount session is reused, then renewed', async ({ world }) => {
  await world.seed();
  expect(await world.run('preview')).toMatchObject({ exitCode: 0 });
  expect(await world.run('preview')).toMatchObject({ exitCode: 0 });
  // Tricount quickly blocks repeated logins.
  expect(world.tricount.logins).toBe(1);

  world.tricount.forgetSessions();
  expect(await world.run('preview')).toMatchObject({ exitCode: 0 });
  expect(world.tricount.logins).toBe(2);
});
