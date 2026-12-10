import { createServer } from 'node:net';

const probeHosts = ['127.0.0.1', '::1', '0.0.0.0', '::'];

/** Judged by briefly binding the port on each local address; it cannot reserve the port. */
export async function isPortFree(port: number): Promise<boolean> {
  for (const host of probeHosts) {
    const result = await tryBind(port, host);
    if (result === 'in-use') return false;
  }
  return true;
}

export async function busyPorts(ports: readonly number[]): Promise<number[]> {
  const busy: number[] = [];
  for (const port of ports) if (!(await isPortFree(port))) busy.push(port);
  return busy;
}

function tryBind(port: number, host: string): Promise<'free' | 'in-use' | 'unavailable'> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      // No IPv6 here is not a conflict.
      resolve(error.code === 'EADDRINUSE' || error.code === 'EACCES' ? 'in-use' : 'unavailable');
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => {
        resolve('free');
      });
    });
  });
}
