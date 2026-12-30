/** The first sync, when both sides already hold a few weeks of expenses. */

import { linksOf } from '../support/actual.ts';
import { expect, test } from '../support/fixtures.ts';
import { IDENTICAL, PENDING, TO_ACTUAL, TO_TRICOUNT } from '../support/review.ts';

function both(share: string) {
  return { Alex: share, Léa: share };
}

test.beforeEach(async ({ world }) => {
  await world.seed(
    { type: 'rule', contains: 'market' },
    { type: 'split', date: '2026-11-30', name: 'Green Grocer', amount: -4180, share: 2090 },
    { type: 'split', date: '2026-12-03', name: 'Supermarket', amount: -5104, share: 2552 },
    { type: 'split', date: '2026-12-07', name: 'Frosty', amount: -2020, share: 1010 },
    { type: 'split', date: '2026-12-08', name: 'Corner Shop', amount: -2474, share: 1237 },
    { type: 'transfer', date: '2026-12-01', note: 'INCOMING TRANSFER', amount: 12_500 },
    { type: 'transfer', date: '2026-12-05', note: 'OUTGOING TRANSFER', amount: -1500 },
    { type: 'typed', date: '2026-12-04', name: 'Baker', amount: -275 },
    { type: 'typed', date: '2026-12-02', name: 'Movies', amount: -900 },
  );
  const { tricount } = world;
  tricount.add({
    label: 'Groceries at Green Grocer',
    amount: '-41.80',
    payer: 'Alex',
    shares: both('-20.90'),
    day: '2026-11-30',
  });
  tricount.add({
    label: 'Ice cream',
    amount: '-20.20',
    payer: 'Alex',
    shares: both('-10.10'),
    day: '2026-12-07',
  });
  tricount.add({
    label: 'Corner',
    amount: '-24.74',
    payer: 'Alex',
    shares: both('-12.37'),
    day: '2026-11-22',
  });
  tricount.add({
    label: 'Transfer from Léa',
    amount: '-125',
    payer: 'Léa',
    shares: { Alex: '-125' },
    day: '2026-12-01',
    type: 'BALANCE',
  });
  tricount.add({
    label: 'Baker',
    amount: '-5.50',
    payer: 'Léa',
    shares: both('-2.75'),
    day: '2026-12-04',
  });
  tricount.add({
    label: 'Cinema tickets',
    amount: '-20',
    payer: 'Léa',
    shares: both('-10'),
    day: '2026-12-02',
  });
  tricount.add({
    label: 'Farmers market',
    amount: '-18.40',
    payer: 'Léa',
    shares: both('-9.20'),
    day: '2026-12-06',
  });
  tricount.add({
    label: 'Drinks',
    amount: '-14',
    payer: 'Léa',
    shares: both('-7'),
    day: '2026-12-09',
  });
});

test('is adjusted by hand, then confirmed', async ({ world, page, review }) => {
  const before = await world.read();
  await page.goto(await world.serve());
  await review.expectRows({ [IDENTICAL]: 4, [TO_TRICOUNT]: 2, [TO_ACTUAL]: 3, [PENDING]: 3 });
  await expect(review.row(IDENTICAL, 'Frosty')).toContainText('the names have nothing in common');
  await expect(review.row(TO_TRICOUNT, 'Corner Shop').getByRole('checkbox')).not.toBeChecked();

  // An unticked line must survive every adjustment below.
  await review.row(TO_ACTUAL, 'Drinks').getByRole('checkbox').uncheck();
  // Link by hand: same amount on distant dates, then different amounts.
  await expect(page.getByText('Not saved yet')).toHaveCount(0);
  await review.link(TO_TRICOUNT, 'Corner Shop', 'Corner');
  await expect(page.getByRole('status')).toContainText('Not saved yet');
  await expect(page.getByRole('status')).toBeInViewport();
  await review.link(TO_ACTUAL, 'Cinema tickets', 'Movies');
  // Both rows stay in place: one holds the link, the other is set aside.
  await expect(review.row(PENDING, 'Movies')).toContainText(
    'The amount will be corrected in Actual',
  );
  const cinema = review.row(TO_ACTUAL, 'Cinema tickets');
  await expect(cinema).toContainText('Linked to “Movies”');
  await expect(cinema.getByRole('checkbox')).not.toBeChecked();
  await expect(cinema.getByRole('checkbox')).toBeDisabled();
  // Tell what a transfer is.
  const transfer = review.row(PENDING, 'OUTGOING TRANSFER');
  await review.choose(transfer, 'This is…', 'a reimbursement to Léa');
  // Separate, then change one's mind.
  await review.separate('Frosty');
  await review.expectRows({ [IDENTICAL]: 3 });
  await review.link(TO_TRICOUNT, 'Frosty', 'Ice cream');

  await review.expectRows({ [IDENTICAL]: 4, [PENDING]: 2 });
  await expect(review.row(TO_ACTUAL, 'Drinks').getByRole('checkbox')).not.toBeChecked();
  await review.expectTicked('To link: 6', 'To create in Tricount: 2', 'To create in Actual: 1');
  expect(world.tricount.received).toStrictEqual([]);

  await review.confirm();
  await expect(page.getByRole('status')).toContainText('Done.');
  await expect(page.getByText('Not saved yet')).toHaveCount(0);

  const [supermarket, reimbursement] = world.tricount.received;
  expect(world.tricount.received).toMatchObject([
    { description: 'Supermarket', amount: { value: '-51.04' }, type_transaction: 'NORMAL' },
    { description: 'Reimbursement', amount: { value: '-15.00' }, type_transaction: 'BALANCE' },
  ]);
  const state = await world.read();
  const links = [...linksOf(state)].toSorted(([a = ''], [b = '']) => a.localeCompare(b));
  expect(Object.fromEntries(links)).toStrictEqual({
    'tricount:op-Groceries at Green Grocer': 2090,
    'tricount:op-Ice cream': 1010,
    'tricount:op-Corner': 1237,
    'tricount:op-Transfer from Léa': -12_500,
    'tricount:op-Baker': -275,
    'tricount:op-Cinema tickets': -1000,
    'tricount:op-Farmers market': -920,
    [`tricount:${supermarket?.uuid}`]: 2552,
    [`tricount:${reimbursement?.uuid}`]: 1500,
  });
  // The label goes to the note, where the rules of Actual find it.
  expect(state.lines.find(({ link }) => link === 'tricount:op-Farmers market')).toMatchObject({
    name: undefined,
    note: 'Farmers market — Flat: €18.40 paid by Léa',
    category: 'Food',
  });
  // The bank is untouched.
  expect(state.bankBalance).toBe(before.bankBalance);
  expect(state.bankNotes).toStrictEqual(before.bankNotes);

  // Reloading replays nothing; only the unticked line remains, then the balances agree.
  await page.reload();
  await review.expectRows({ [IDENTICAL]: 0, [TO_TRICOUNT]: 0, [TO_ACTUAL]: 1 });
  await review.confirm();
  await expect(page.getByText('Everything is up to date')).toBeVisible();
  await expect(page.locator('.balances p', { hasText: 'Gap' })).toContainText('€0.00');
  expect(world.tricount.received).toHaveLength(2);
});

test('writes nothing before it is confirmed', async ({ world, page, review }) => {
  const before = await world.read();
  await page.goto(await world.serve());
  await review.link(TO_TRICOUNT, 'Corner Shop', 'Corner');
  const { exitCode } = await world.run('preview');

  expect(exitCode).toBe(0);
  expect(await world.read()).toStrictEqual(before);
  expect(world.tricount.received).toStrictEqual([]);
  expect(world.tricount.isJoined).toBe(false);
});

test('writes nothing once everything is unticked', async ({ world, page, review }) => {
  const before = await world.read();
  await page.goto(await world.serve());
  for (const title of [IDENTICAL, TO_TRICOUNT, TO_ACTUAL]) {
    const tickAll = page.getByLabel(`Tick all: ${title}`);
    await tickAll.check();
    await tickAll.uncheck();
  }
  await expect(page.getByText('Nothing is ticked')).toBeVisible();
  await review.confirm();

  await expect(page.getByRole('status')).toContainText('Nothing was written');
  expect(await world.read()).toStrictEqual(before);
  expect(world.tricount.received).toStrictEqual([]);
});

test.describe('on a phone in French', () => {
  test.use({ locale: 'fr-FR', viewport: { width: 360, height: 640 } });

  test('fits the screen', async ({ world, page, review }) => {
    await page.goto(await world.serve());
    await review.expectRows({ 'À vous de trancher': 3 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
    // At the very bottom, the fixed bar must not cover the last operation.
    await page.evaluate(() => {
      scrollTo(0, document.body.scrollHeight);
    });
    const last = await page.locator('.row').last().boundingBox();
    const bar = await page.locator('.bar').boundingBox();
    expect((last?.y ?? Infinity) + (last?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);

    await page.getByRole('button', { name: 'Valider' }).click();
    await expect(page.getByRole('status')).toContainText('C’est fait.');
  });
});
