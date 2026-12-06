import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { waitForHttp } from './network';

let server: Server | undefined;

afterEach(async () => {
  const closing = server;
  server = undefined;
  if (closing) await new Promise((resolve) => closing.close(resolve));
});

async function serve(status: () => number): Promise<string> {
  server = createServer((_request, response) => {
    response.writeHead(status()).end();
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

describe('waitForHttp', () => {
  it('waits until the server answers with success', async () => {
    let requests = 0;
    const url = await serve(() => (++requests < 3 ? 404 : 200));
    await waitForHttp(url, AbortSignal.timeout(5_000));
    expect(requests).toBe(3);
  });

  it('does not accept a server that only answers with errors', async () => {
    const url = await serve(() => 404);
    await expect(waitForHttp(url, AbortSignal.timeout(500))).rejects.toThrow('did not respond');
  });
});
