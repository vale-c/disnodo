import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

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

/** Polls `url` until it answers with a 2xx status, or `signal` aborts. */
export async function waitForHttp(url: string, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(1_000)]),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // Not listening yet, or the attempt timed out.
    }
    await delay(100, undefined, { signal }).catch(() => undefined);
  }
  throw new Error(`${url} did not respond`);
}
