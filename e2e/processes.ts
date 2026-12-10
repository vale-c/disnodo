import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function processesMentioning(pattern: string): number[] {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}

export const parentOf = (pid: number) =>
  Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')[1]);

export function openFiles(pid: number): string[] {
  return readdirSync(`/proc/${pid}/fd`).map((fd) => {
    try {
      return readlinkSync(`/proc/${pid}/fd/${fd}`);
    } catch {
      return '';
    }
  });
}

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

export const runtimePid = (userDataDir: string) =>
  (
    JSON.parse(readFileSync(join(userDataDir, 'runtime', 'runtime-v2.json'), 'utf8')) as {
      pid: number;
    }
  ).pid;

/**
 * Ends what a test left of this folder's runtime. SIGTERM first, so a packaged runtime unmounts
 * its AppImage copy instead of leaving the mount stale.
 */
export async function killRuntimes(userDataDir: string): Promise<void> {
  const signal = (name: NodeJS.Signals) => {
    for (const pid of runtimesFor(userDataDir)) {
      try {
        process.kill(pid, name);
      } catch {
        // Exited since it was found.
      }
    }
  };
  signal('SIGTERM');
  const deadline = Date.now() + 5_000;
  while (runtimesFor(userDataDir).length > 0 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  signal('SIGKILL');
}

export const keptShells = (page: Page) =>
  page.evaluate(async () =>
    (await window.disnodo.terminal.list()).flatMap((session) =>
      session.status.kind === 'running' && session.persistent
        ? [{ id: session.id, pid: session.status.pid }]
        : [],
    ),
  );
