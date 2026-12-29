/** Copies of the same fact that must agree. */

import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULTS, REQUIRED } from '../settings/settings.ts';

const ROOT = join(import.meta.dirname, '../..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

describe('the example of settings', () => {
  const documented = [...read('.env.example').matchAll(/^(#?)([A-Z_]+)=(.*)$/gmu)];

  it('describes every setting', () => {
    const names = documented.map(([, , name]) => name);

    expect(new Set(names)).toStrictEqual(new Set([...REQUIRED, ...Object.keys(DEFAULTS)]));
  });

  it('shows the default of the optional ones', () => {
    const { APP_PASSWORD: _, ...defaults } = DEFAULTS;
    const optional = documented.filter(([line]) => line.startsWith('#'));

    expect(new Map(optional.map(([, , name, value]) => [name, value]))).toStrictEqual(
      new Map<string | undefined, string | undefined>(Object.entries(defaults)),
    );
  });
});

describe('the versions', () => {
  it.each([
    { tool: 'Node', pin: /(?<=^node = ")[\d.]+/mu, copy: /(?<=^FROM node:)[\d.]+/gmu },
    { tool: 'Yarn', pin: /(?<=cli-dist" = ")[\d.]+/u, copy: /(?<=cli-dist@)[\d.]+/gu },
  ])('of $tool are the same in the image and in the toolchain', ({ pin, copy }) => {
    const inImage = read('docker/Dockerfile').match(copy);

    expect(inImage).not.toBeNull();
    expect(new Set(inImage)).toStrictEqual(new Set(pin.exec(read('mise.toml'))));
  });

  it('of Yarn is the one package.json asks for', () => {
    const version = /(?<="yarn@)[\d.]+/u.exec(read('package.json'));

    expect(version).not.toBeNull();
    expect(read('mise.toml')).toContain(`cli-dist" = "${version?.[0]}"`);
  });

  it('of GitHub actions are commits', () => {
    const workflows = globSync('.github/workflows/*.y*ml', { cwd: ROOT });
    const actions = workflows.flatMap((path) =>
      [...read(path).matchAll(/uses:\s*(\S+)/gu)].map(([action]) => action),
    );

    expect(actions).not.toStrictEqual([]);
    expect(actions.filter((action) => !/@[0-9a-f]{40}$/u.test(action))).toStrictEqual([]);
  });
});
