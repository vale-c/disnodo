import { createServer } from 'node:net';

/**
 * Asks the OS for a currently free port on `host`. Nothing reserves it: a
 * caller must still handle a bind failure.
 */
export async function findFreePort(host = '127.0.0.1'): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') throw new Error('No port assigned');
  return address.port;
}
