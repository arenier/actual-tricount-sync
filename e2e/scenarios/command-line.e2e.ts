/** Without the page. */

import { expect, test } from '../support/fixtures.ts';

test('syncs with three members', async ({ world }) => {
  world.tricount.members.push('Tom');
  await world.seed(
    { type: 'split', date: '2026-12-03', name: 'Supermarket', amount: -3000, share: 2000 },
    { type: 'transfer', date: '2026-12-05', note: 'OUTGOING TRANSFER', amount: -1500 },
  );
  const preview = await world.run('preview');
  expect(preview.stdout).toContain('nothing was written');
  const [, ref] = /--answer (\w+)=Tom/u.exec(preview.stdout) ?? [];

  const done = await world.run('apply', '--answer', `${ref}=Tom`);
  expect(done).toMatchObject({ exitCode: 0, stderr: '' });
  expect(done.stdout).toContain('Gap since Nov 20, 2026 €0.00');
  expect(world.tricount.operations).toMatchObject([
    { label: 'Supermarket', shares: { Alex: '-10.00', Léa: '-10.00', Tom: '-10.00' } },
    { label: 'Reimbursement', shares: { Tom: '-15.00' } },
  ]);

  const again = await world.run('apply');
  expect(again.stdout).toContain('Everything is up to date');
  expect(world.tricount.received).toHaveLength(2);
});

test('names a cheque after the note typed on its shared part', async ({ world }) => {
  await world.seed(
    { type: 'cheque', date: '2026-12-03', note: 'Birthday gift', amount: -5000, share: 2500 },
    { type: 'cheque', date: '2026-12-04', amount: -3000, share: 1500 },
  );
  const preview = await world.run('preview');
  expect(preview.stdout).toContain('Birthday gift');

  expect(await world.run('apply')).toMatchObject({ exitCode: 0, stderr: '' });
  expect(world.tricount.received).toMatchObject([
    { description: 'Birthday gift', amount: { value: '-50.00' } },
    { description: 'Untitled', amount: { value: '-30.00' } },
  ]);
});

test('tells apart the gap that precedes the start date', async ({ world }) => {
  await world.seed(
    { type: 'split', date: '2026-10-02', name: 'Garage', amount: -9000, share: 4500 },
    { type: 'split', date: '2026-12-04', name: 'Bookshop', amount: -2400, share: 1200 },
  );
  const { stdout } = await world.run('preview');
  expect(stdout).toContain('Gap since Nov 20, 2026 +€12.00');
  expect(stdout).toContain('Another gap of +€45.00 comes from before Nov 20, 2026');
});

test('leaves out probable duplicates', async ({ world }) => {
  await world.seed(
    { type: 'split', date: '2026-12-03', name: 'Bistro', amount: -2000, share: 1500 },
    { type: 'split', date: '2026-12-04', name: 'Bookshop', amount: -2400, share: 1200 },
  );
  world.tricount.add({
    label: 'Lunch',
    amount: '-20.50',
    payer: 'Alex',
    shares: { Alex: '-5.20', Léa: '-15.30' },
    day: '2026-12-03',
  });
  const preview = await world.run('preview');
  expect(preview.stdout).toContain('Missing from Tricount, will be created (1)');
  expect(preview.stdout).toMatch(/Probable duplicates.* \(1\)\n.*Bistro {2}<\?> {2}.*Lunch/u);

  expect(await world.run('apply')).toMatchObject({ exitCode: 0 });
  expect(world.tricount.received).toMatchObject([{ description: 'Bookshop' }]);
});

test('explains an answer it cannot read', async ({ world }) => {
  const { exitCode, stderr } = await world.run('apply', '--answer', 'Tom');
  expect(exitCode).toBe(1);
  expect(stderr).toContain('--answer expects REF=ANSWER');
});

test('explains a command it does not know', async ({ world }) => {
  const { exitCode, stderr } = await world.run('aply');
  expect(exitCode).toBe(1);
  expect(stderr).toContain('--help');
});
