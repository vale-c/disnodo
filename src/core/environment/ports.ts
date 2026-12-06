import { createServer } from 'node:net';

/** Every address a local development server is likely to listen on. */
const probeHosts = ['127.0.0.1', '::1', '0.0.0.0', '::'];

/**
 * Whether nothing listens on `port`, judged by briefly binding it on each
 * local address. A probe cannot reserve the port: a caller must still handle
 * a bind failure when the real server starts.
 */
export async function isPortFree(port: number): Promise<boolean> {
  for (const host of probeHosts) {
    const result = await tryBind(port, host);
    if (result === 'in-use') return false;
  }
  return true;
}

/** The ports of `ports` that something is listening on. */
export async function busyPorts(ports: readonly number[]): Promise<number[]> {
  const busy: number[] = [];
  for (const port of ports) if (!(await isPortFree(port))) busy.push(port);
  return busy;
}

function tryBind(port: number, host: string): Promise<'free' | 'in-use' | 'unavailable'> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      // No IPv6 on this machine is not a conflict.
      resolve(error.code === 'EADDRINUSE' || error.code === 'EACCES' ? 'in-use' : 'unavailable');
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => {
        resolve('free');
      });
    });
  });
}
