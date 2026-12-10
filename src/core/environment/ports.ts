import { createHash } from 'node:crypto';
import { createServer } from 'node:net';

const probeHosts = ['127.0.0.1', '::1', '0.0.0.0', '::'];

// Below the ephemeral ranges (Linux 32768+, elsewhere 49152+) and Kubernetes NodePorts (30000+).
const firstPort = 20_000;
const blockSize = 10;
const blockCount = 1_000;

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

/** The same block on every launch, from the workspace's ID, so nothing needs storing. */
export function preferredPorts(workspaceId: string): number[] {
  return blockPorts(preferredBlock(workspaceId));
}

export interface PortClaim {
  readonly ports: readonly number[];
  release(): void;
}

/** The blocks this app's services hold, so two never share one. */
export class PortBlocks {
  readonly #held = new Set<number>();

  /** From the workspace's own block upward, wrapping, to the first that no service here holds and whose ports are all free. */
  async claim(workspaceId: string): Promise<PortClaim> {
    const preferred = preferredBlock(workspaceId);
    for (let step = 0; step < blockCount; step++) {
      const block = (preferred + step) % blockCount;
      if (this.#held.has(block)) continue;
      // Held before the probe, so a start that probes meanwhile moves on.
      this.#held.add(block);
      const ports = blockPorts(block);
      if ((await busyPorts(ports)).length === 0) {
        return { ports, release: () => this.#held.delete(block) };
      }
      this.#held.delete(block);
    }
    throw new Error(`No free block of ${blockSize} ports from ${firstPort}`);
  }
}

function preferredBlock(workspaceId: string): number {
  return createHash('sha256').update(workspaceId).digest().readUInt32BE(0) % blockCount;
}

function blockPorts(block: number): number[] {
  const first = firstPort + block * blockSize;
  return Array.from({ length: blockSize }, (_, offset) => first + offset);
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
