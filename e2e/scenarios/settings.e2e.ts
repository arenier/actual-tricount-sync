/** What stops a sync before it starts: a wrong setting, or a Tricount it cannot follow. */

import { expect, test } from '../support/fixtures.ts';
import { TO_ACTUAL } from '../support/review.ts';

const PIZZA = {
  label: 'Pizza',
  amount: '-30',
  payer: 'Léa',
  shares: { Alex: '-15', Léa: '-15' },
  day: '2026-12-06',
};

test('a wrong setting of Actual is explained', async ({ world, page }) => {
  await world.seed();
  for (const [environment, message] of [
    [{ ACTUAL_PASSWORD: 'wrong' }, 'Actual refuses the password'],
    [{ ACTUAL_BUDGET: 'Other' }, 'Budgets: E2E budget'],
    [{ ACTUAL_ACCOUNT: 'Other' }, 'The account “Other” does not exist'],
    [{ ACTUAL_URL: 'http://127.0.0.1:9' }, 'Actual cannot be reached'],
  ] as const) {
    await page.goto(await world.serve(environment));
    await expect(page.getByRole('alert')).toContainText(message);
  }
});

test('two budgets with the same name are not guessed between', async ({ world, page }) => {
  await world.seed();
  await world.seed();
  await page.goto(await world.serve());
  await expect(page.getByRole('alert')).toContainText('Put the sync ID in ACTUAL_BUDGET');
});

test('an encrypted budget opens with its password only', async ({ world, page, review }) => {
  await world.seed();
  await world.encryptBudget('e2e-encryption');
  world.tricount.add(PIZZA);
  for (const password of ['', 'wrong']) {
    await page.goto(await world.serve({ ACTUAL_ENCRYPTION_PASSWORD: password }));
    await expect(page.getByRole('alert')).toContainText('This budget is encrypted');
  }

  await page.goto(await world.serve({ ACTUAL_ENCRYPTION_PASSWORD: 'e2e-encryption' }));
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
});

test('a Tricount in another currency is refused', async ({ world, page }) => {
  await world.seed();
  world.tricount.add(PIZZA);
  world.tricount.currency = 'CHF';
  await page.goto(await world.serve());
  await expect(page.getByRole('alert')).toContainText('in CHF, but EUR is expected');
});

test('members with the same name are refused', async ({ world, page }) => {
  await world.seed();
  world.tricount.members.push('LÉA');
  await page.goto(await world.serve());
  await expect(page.getByRole('alert')).toContainText('all with different names');
});

test('shares that miss their total are pointed out', async ({ world, page, review }) => {
  await world.seed();
  world.tricount.add({ ...PIZZA, shares: { Alex: '-15', Léa: '-14' } });
  await page.goto(await world.serve());
  await expect(page.getByText('the shares and the total differ by €1.00')).toBeVisible();
  await review.expectRows({ [TO_ACTUAL]: 1 });
});
