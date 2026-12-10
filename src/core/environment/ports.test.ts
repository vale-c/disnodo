import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { findFreePort, listen } from './fixture';
import { isPortFree, preferredPorts } from './ports';

describe('port probe', () => {
  it('sees listeners on every local address', async () => {
    const port = await findFreePort();
    for (const host of ['127.0.0.1', '::1', '0.0.0.0', '::']) {
      const server = await listen(port, host);
      expect(await isPortFree(port)).toBe(false);
      await new Promise((resolve) => server.close(resolve));
      expect(await isPortFree(port)).toBe(true);
    }
  });
});

describe('workspace ports', () => {
  it('keeps every port below the ranges systems assign to outbound connections', () => {
    const ports = Array.from({ length: 5_000 }, () => preferredPorts(randomUUID())).flat();
    expect(Math.min(...ports)).toBeGreaterThanOrEqual(10_000);
    // Linux's default ephemeral range starts at 32768, the one macOS and Windows use at 49152.
    expect(Math.max(...ports)).toBeLessThan(32_768);
  });
});
