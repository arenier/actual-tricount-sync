import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const START_TIMEOUT = 30_000;

/** A program of the tests, and all it printed. */
export class Program {
  stdout = '';
  stderr = '';
  readonly #process: ChildProcess;
  readonly #closed: Promise<unknown>;

  constructor(script: string, args: readonly string[], env: NodeJS.ProcessEnv) {
    this.#process = spawn(process.execPath, [script, ...args], { env });
    this.#closed = once(this.#process, 'close');
    this.#process.stdout?.setEncoding('utf8').on('data', (text: string) => {
      this.stdout += text;
    });
    this.#process.stderr?.setEncoding('utf8').on('data', (text: string) => {
      this.stderr += text;
    });
  }

  /** Resolves once it ended by itself. */
  async exitCode(): Promise<number | null> {
    await this.#closed;
    return this.#process.exitCode;
  }

  async stop(): Promise<number | null> {
    this.#process.kill();
    return this.exitCode();
  }

  /** Resolves once `url` answers, even with an error. */
  async answersAt(url: string): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT;
    while (this.#process.exitCode === null && Date.now() < deadline) {
      try {
        await fetch(url);
        return;
      } catch {
        await sleep(50);
      }
    }
    throw new Error(`${url} does not answer:\n${this.stdout}${this.stderr}`);
  }
}
