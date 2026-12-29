import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { ACTUAL_PASSWORD, BUDGET, encrypt, read, seed } from './actual.ts';
import type { Operation, State } from './actual.ts';
import { FakeTricount, TOKEN } from './fake-tricount.ts';
import { freePort } from './network.ts';
import { Program } from './program.ts';

const LAUNCHER = join(import.meta.dirname, 'launch.ts');
const ACTUAL_SERVER = join(
  import.meta.dirname,
  '../../node_modules/@actual-app/sync-server/build/bin/actual-server.js',
);

/** All a test handles: both sides, the command line and the page. */
export class World {
  readonly tricount = new FakeTricount('Alex', 'Léa');
  readonly #folder: string;
  readonly #programs: Program[] = [];
  #actualUrl = '';
  #actual: Program | undefined;
  #actualEnv: NodeJS.ProcessEnv = {};
  #env: NodeJS.ProcessEnv = {};

  constructor(folder: string) {
    this.#folder = folder;
  }

  /** The Actual server is new for each test: a shared one allows 500 requests per minute. */
  async start(): Promise<void> {
    const dataDir = join(this.#folder, 'actual');
    await mkdir(dataDir, { recursive: true });
    const port = await freePort();
    this.#actualUrl = `http://127.0.0.1:${port}`;
    this.#actualEnv = {
      ...process.env,
      ACTUAL_DATA_DIR: dataDir,
      ACTUAL_HOSTNAME: '127.0.0.1',
      ACTUAL_PORT: port,
    };
    await this.startActual();
    await fetch(`${this.#actualUrl}/account/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ACTUAL_PASSWORD }),
    });
    this.#env = {
      PATH: process.env['PATH'],
      LC_ALL: 'C.UTF-8',
      ACTUAL_URL: this.#actualUrl,
      ACTUAL_PASSWORD,
      ACTUAL_BUDGET: BUDGET,
      TRICOUNT_LINK: `https://tricount.com/${TOKEN}`,
      TRICOUNT_MEMBER: 'Alex',
      SYNC_SINCE: '2026-11-20',
      STATE_DIR: join(this.#folder, 'state'),
      E2E_TRICOUNT_URL: await this.tricount.start(),
    };
  }

  /** Also restarts it, with the same data, after `stopActual`. */
  async startActual(): Promise<void> {
    this.#actual = new Program(ACTUAL_SERVER, [], this.#actualEnv);
    this.#programs.push(this.#actual);
    await this.#actual.answersAt(this.#actualUrl);
  }

  async stopActual(): Promise<void> {
    await this.#actual?.stop();
  }

  /** Returns all that the programs printed. */
  async stop(): Promise<string> {
    await Promise.all(this.#programs.map(async (program) => program.stop()));
    this.tricount.stop();
    return this.#programs.map(({ stdout, stderr }) => stdout + stderr).join('\n');
  }

  async seed(...operations: Operation[]): Promise<void> {
    await seed(this.#actualUrl, operations);
  }

  async encryptBudget(password: string): Promise<void> {
    await encrypt(this.#actualUrl, password);
  }

  async read(): Promise<State> {
    return read(this.#actualUrl);
  }

  async run(
    ...args: string[]
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
    const program = new Program(LAUNCHER, args, this.#env);
    this.#programs.push(program);
    const exitCode = await program.exitCode();
    return { exitCode, stdout: program.stdout, stderr: program.stderr };
  }

  /** Starts the review page and returns its address. */
  async serve(environment: NodeJS.ProcessEnv = {}): Promise<string> {
    const port = await freePort();
    const page = new Program(LAUNCHER, [], { ...this.#env, ...environment, PORT: port });
    this.#programs.push(page);
    const url = `http://127.0.0.1:${port}/`;
    await page.answersAt(`${url}health`);
    return url;
  }
}
