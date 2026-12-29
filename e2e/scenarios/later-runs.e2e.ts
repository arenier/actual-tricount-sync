/** What changes in Tricount after a first sync. */

import { linksOf } from '../support/actual.ts';
import { expect, test } from '../support/fixtures.ts';
import { UPDATES } from '../support/review.ts';

test.beforeEach('a pizza paid by Léa is already in Actual', async ({ world }) => {
  await world.seed();
  world.tricount.add({
    label: 'Pizza',
    amount: '-30',
    payer: 'Léa',
    shares: { Alex: '-15', Léa: '-15' },
    day: '2026-12-06',
  });
  expect(await world.run('apply')).toMatchObject({ exitCode: 0, stderr: '' });
  expect(linksOf(await world.read())).toStrictEqual(new Map([['tricount:op-Pizza', -1500]]));
});

test('a change in Tricount reaches Actual', async ({ world, page, review }) => {
  world.tricount.change('Pizza', { amount: '-40', shares: { Alex: '-20', Léa: '-20' } });
  await page.goto(await world.serve());
  await expect(review.row(UPDATES, 'Pizza')).toContainText('was −€15.00');
  await review.confirm();

  await expect(page.getByText('Everything is up to date')).toBeVisible();
  expect(linksOf(await world.read())).toStrictEqual(new Map([['tricount:op-Pizza', -2000]]));
});

test('a deletion in Tricount reaches Actual', async ({ world, page, review }) => {
  world.tricount.add({
    label: 'Coffee',
    amount: '-4',
    payer: 'Léa',
    shares: { Alex: '-2', Léa: '-2' },
    day: '2026-12-07',
  });
  world.tricount.remove('Pizza');
  await page.goto(await world.serve());
  await expect(review.row(UPDATES, 'Pizza')).toContainText('will be deleted from Actual');
  await review.confirm();

  await expect(page.getByText('Everything is up to date')).toBeVisible();
  expect(linksOf(await world.read())).toStrictEqual(new Map([['tricount:op-Coffee', -200]]));
});

test('an empty Tricount does not empty Actual', async ({ world, page }) => {
  world.tricount.remove('Pizza');
  await page.goto(await world.serve());
  await expect(page.getByRole('alert')).toContainText('Stopped as a precaution');

  expect(await world.run('apply')).toMatchObject({ exitCode: 1 });
  expect(linksOf(await world.read())).toStrictEqual(new Map([['tricount:op-Pizza', -1500]]));
});
