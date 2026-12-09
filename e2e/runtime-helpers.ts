import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every process started as this folder's runtime, found by the environment it started with. */
export function runtimesFor(userDataDir: string): number[] {
  const marker = `DISNODO_RUNTIME_DIR=${join(userDataDir, 'runtime')}\0`;
  return readdirSync('/proc').flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      return readFileSync(`/proc/${entry}/environ`, 'latin1').includes(marker)
        ? [Number(entry)]
        : [];
    } catch {
      return [];
    }
  });
}

/** Kills what a failed test left of this folder's runtime, so nothing outlives the test. */
export function killRuntimes(userDataDir: string): void {
  for (const pid of runtimesFor(userDataDir)) signal(pid, 'SIGKILL');
}

/** Signals `pid`, which may have exited since it was found. */
export function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // Gone already.
  }
}
