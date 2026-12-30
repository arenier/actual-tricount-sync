/** Command line: `serve` opens the review page, `preview` and `apply` do without it. */

import { parseArgs } from 'node:util';

import { serve } from '@hono/node-server';

import { isLanguage } from '../i18n/messages.ts';
import { Translator } from '../i18n/translator.ts';
import { NO_DECISIONS } from '../planning/plan.ts';
import { doubtsOf } from '../planning/doubts.ts';
import { makePlan } from '../planning/planner.ts';
import { printBalances, printPlan } from './report.ts';
import { DEFAULTS, readSettings } from '../settings/settings.ts';
import type { Environment, Settings } from '../settings/settings.ts';
import { SyncError } from '../sync/sync-error.ts';
import { Synchronizer } from '../sync/synchronizer.ts';
import { createApp } from '../web/app.ts';

const COMMANDS = ['serve', 'preview', 'apply'] as const;
type Command = (typeof COMMANDS)[number];

const HELP = `Usage: yarn start [command] [options]

Commands:
  serve      open the review page (default)
  preview    print what would be done, write nothing
  apply      do it all, without review

Options:
  --answer REF=ANSWER    settle a pending case; may be repeated
  --help                 show this message

Settings come from the environment: see .env.example.`;

interface Arguments {
  readonly command: Command;
  readonly answers: ReadonlyMap<string, string>;
  readonly help: boolean;
}

function readAnswer(value: string): [string, string] {
  const [, ref, answer] = /^([^=]+)=(.+)$/u.exec(value) ?? [];
  if (ref === undefined || answer === undefined) {
    throw new SyncError('invalid_answer', { value });
  }
  return [ref, answer];
}

function readArguments(args: readonly string[]): Arguments {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        answer: { type: 'string', multiple: true, default: [] },
        help: { type: 'boolean', default: false },
      },
    });
  } catch {
    throw new SyncError('invalid_command');
  }
  const { values, positionals } = parsed;
  const [given = 'serve', ...more] = positionals;
  const command = COMMANDS.find((name) => name === given);
  if (command === undefined || more.length > 0) {
    throw new SyncError('invalid_command');
  }
  return {
    command,
    answers: new Map(values.answer.map((answer) => readAnswer(answer))),
    help: values.help,
  };
}

/** Resolves once the server is asked to stop and has answered what it was doing. */
async function serveUntilStopped(
  app: ReturnType<typeof createApp>,
  settings: Settings,
  t: Translator,
): Promise<void> {
  const { host, port } = settings;
  const server = serve({ fetch: app.fetch, hostname: host, port }, () => {
    console.log(t.text('serving', { url: `http://${host}:${port}/` }));
  });
  const { promise, resolve, reject } = Promise.withResolvers<null>();
  server.on('error', reject);
  // A container runs this as process 1, which ignores these signals unless told otherwise.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => {
        resolve(null);
      });
    });
  }
  await promise;
}

async function run(
  { command, answers }: Arguments,
  settings: Settings,
  t: Translator,
  tricountUrl?: string,
) {
  const synchronizer = new Synchronizer(settings, tricountUrl);
  if (command === 'serve') {
    await serveUntilStopped(createApp(synchronizer, settings), settings, t);
    return;
  }
  const { since } = settings;
  let decisions = { ...NO_DECISIONS, answers };
  if (command === 'apply') {
    printPlan(await synchronizer.apply({ since, decisions, translator: t }), t);
    console.log(`\n${t.text('applied')}`);
    decisions = { ...NO_DECISIONS, answers: new Map() };
  }
  const snapshot = await synchronizer.read({ reuse: true });
  const plan = makePlan(snapshot, since, decisions);
  printPlan(plan, t, doubtsOf(plan, decisions));
  printBalances(snapshot, plan, since, t);
  if (command === 'preview') {
    console.log(t.text('nothing_written'));
  }
}

/** Returns the exit code. `tricountUrl` lets the end-to-end tests put a fake in place of Tricount. */
export async function main(
  args: readonly string[],
  environment: Environment,
  tricountUrl?: string,
): Promise<number> {
  const locale =
    [environment['LC_ALL'], environment['LC_MESSAGES'], environment['LANG']].find(Boolean) ?? '';
  const language = locale.slice(0, 2);
  // Until the settings are checked, any valid currency will do: errors show no amount.
  const messages = new Translator(isLanguage(language) ? language : 'en', DEFAULTS.CURRENCY);
  try {
    const parsed = readArguments(args);
    if (parsed.help) {
      console.log(HELP);
      return 0;
    }
    const settings = readSettings(environment);
    await run(parsed, settings, new Translator(messages.language, settings.currency), tricountUrl);
    return 0;
  } catch (error) {
    if (error instanceof SyncError) {
      console.error(messages.error(error));
      return 1;
    }
    throw error;
  }
}
