import { closeSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { sep } from 'node:path';

/** A descriptor a child would inherit: its number and what it refers to. */
export type Descriptor = readonly [fd: number, target: string];

const closeOnExec = 0o2000000;

/**
 * The descriptors this process holds open without close-on-exec, which a child it starts inherits:
 * Chromium leaves many, such as its caches and pipes. Linux only; other
 * platforms start children with only what they are given.
 */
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
      // Event descriptors name no particular object, and the executable's own files it may use.
      if (target.startsWith('anon_inode:')) continue;
      if (keepUnder.some((dir) => target.startsWith(dir + sep))) continue;
      found.push([fd, target]);
    } catch {
      // Closed meanwhile.
    }
  }
  return found;
}

/**
 * Closes what the parent listed as inherited, each only while it still refers to the same object,
 * so nothing this process opened itself is touched.
 */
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
