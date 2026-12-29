import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';

/** Starts the server on a free port and returns its address. */
export async function addressOf(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Not listening on a port');
  }
  return `http://127.0.0.1:${address.port}`;
}

export async function freePort(): Promise<string> {
  const server = createServer();
  const { port } = new URL(await addressOf(server));
  server.close();
  await once(server, 'close');
  return port;
}
