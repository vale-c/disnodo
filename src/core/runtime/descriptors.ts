import { closeSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { sep } from 'node:path';

export type Descriptor = readonly [fd: number, target: string];

const closeOnExec = 0o2000000;

/** Descriptors without close-on-exec, which a child inherits: Chromium leaves many. Linux only. */
export function inheritableDescriptors(keepUnder: readonly string[]): Descriptor[] {
  if (process.platform !== 'linux') return [];
  const found: Descriptor[] = [];
  for (const entry of readdirSync('/proc/self/fd')) {
    const fd = Number(entry);
    if (fd <= 2) continue;
    try {
      const flags = /flags:\s+(\d+)/.exec(readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'))?.[1];
      if (flags === undefined || (parseInt(flags, 8) & closeOnExec) !== 0) continue;
      const target = readlinkSync(`/proc/self/fd/${fd}`);
      // Event descriptors name no object; files under `keepUnder` are the executable's own.
      if (target.startsWith('anon_inode:')) continue;
      if (keepUnder.some((dir) => target.startsWith(dir + sep))) continue;
      found.push([fd, target]);
    } catch {
      // Closed meanwhile.
    }
  }
  return found;
}

/** Closes the listed descriptors, each only while it still refers to the same object. */
export function closeInherited(listed: readonly Descriptor[]): number {
  let closed = 0;
  for (const [fd, target] of listed) {
    try {
      if (readlinkSync(`/proc/self/fd/${fd}`) !== target) continue;
      closeSync(fd);
      closed += 1;
    } catch {
      // Not inherited after all.
    }
  }
  return closed;
}
