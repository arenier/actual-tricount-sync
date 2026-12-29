/** Runs the real program against the fake Tricount: only the address of the API changes. */

import { main } from '../../src/cli/cli.ts';

process.exitCode = await main(process.argv.slice(2), process.env, process.env['E2E_TRICOUNT_URL']);
