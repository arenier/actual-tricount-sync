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
  expect(done.stdout).toContain('Gap €0.00');
  expect(world.tricount.operations).toMatchObject([
    { label: 'Supermarket', shares: { Alex: '-10.00', Léa: '-10.00', Tom: '-10.00' } },
    { label: 'Reimbursement', shares: { Tom: '15.00' } },
  ]);

  const again = await world.run('apply');
  expect(again.stdout).toContain('Everything is up to date');
  expect(world.tricount.received).toHaveLength(2);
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
