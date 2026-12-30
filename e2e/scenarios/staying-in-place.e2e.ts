/** Every action loads a new page, which must not lose the user. */

import { expect, test } from '../support/fixtures.ts';
import { TO_ACTUAL } from '../support/review.ts';

const DAYS = Array.from(
  { length: 12 },
  (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`,
);

test.beforeEach('a long list', async ({ world, page }) => {
  await world.seed();
  for (const [index, day] of DAYS.entries()) {
    world.tricount.add({
      label: `Meal ${day}`,
      amount: `-${index * 20 + 10}`,
      payer: 'Léa',
      shares: { Alex: `-${index * 10 + 5}`, Léa: `-${index * 10 + 5}` },
      day,
    });
  }
  await page.setViewportSize({ width: 900, height: 500 });
  await page.goto(await world.serve());
});

test('the page stays where it was once confirmed', async ({ page, review }) => {
  await page.getByLabel(`Tick all: ${TO_ACTUAL}`).uncheck();
  await review.row(TO_ACTUAL, 'Meal 2026-12-02').getByRole('checkbox').check();
  const next = review.row(TO_ACTUAL, 'Meal 2026-12-08');
  await next.evaluate((row) => {
    row.scrollIntoView({ block: 'start' });
  });
  const before = await next.boundingBox();
  await review.confirm();

  await review.expectRows({ [TO_ACTUAL]: DAYS.length - 1 });
  // One row less above: only its place on the screen matters.
  expect((await next.boundingBox())?.y).toBeCloseTo(before?.y ?? NaN, 0);
  await expect(page.getByRole('status')).toBeInViewport();
  await expect(page.getByRole('status')).toContainText('Done. Created in Actual: 1');
});

test('a folded section stays folded, its boxes still count', async ({ page, review }) => {
  const heading = page.getByRole('heading', { name: TO_ACTUAL });
  const meal = review.row(TO_ACTUAL, 'Meal 2026-12-02');
  await meal.getByRole('checkbox').uncheck();
  await heading.click();
  await expect(meal).toBeHidden();
  await review.expectTicked(`To create in Actual: ${DAYS.length - 1}`);
  await review.confirm();

  await expect(page.getByRole('status')).toContainText(`Created in Actual: ${DAYS.length - 1}`);
  await expect(meal).toBeHidden();
  await heading.click();
  await expect(meal).toBeVisible();
});
