import { homedir } from 'node:os';

/** `path` with the home directory abbreviated to `~`. */
export function displayPath(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
