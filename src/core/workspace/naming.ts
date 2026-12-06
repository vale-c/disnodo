import { homedir } from 'node:os';

/** Characters kept in a workspace's branch and folder name. */
const slugLimit = 60;

/**
 * The branch and folder name for a workspace called `name`: lowercase
 * letters, digits, dots, underscores and single dashes. Empty when `name`
 * has none of those.
 */
export function workspaceSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+/, '')
    .slice(0, slugLimit)
    .replace(/[-.]+$/, '')
    .replace(/\.lock$/, '-lock');
}

/** `path` with the home directory abbreviated to `~`. */
export function displayPath(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
