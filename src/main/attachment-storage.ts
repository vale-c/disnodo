import { constants, unlinkSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AttachmentId } from '@shared/attachments';
import type { TerminalSessionId } from '@shared/terminal';

const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const payloadPattern = /^image\.[a-z0-9]+$/;
const marker = 'session';

export class AttachmentStorage {
  readonly #root: string;
  readonly #sessions = new Map<string, Set<string>>();

  constructor(root: string) {
    this.#root = root;
  }

  /** Returns the copy's real path: the app's data folder may be reached through a symlink. */
  async save(id: AttachmentId, extension: string, bytes: Uint8Array): Promise<string> {
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.#root)).isDirectory())
      throw new Error('The attachment folder is invalid.');
    const directory = join(this.#root, id);
    await mkdir(directory, { mode: 0o700 });
    const path = join(directory, `image${extension}`);
    try {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
      return await realpath(path);
    } catch (error) {
      await this.discard(id);
      throw error;
    }
  }

  /** Record ownership before handing a path to the process, with no async gap. */
  deliver<T>(ids: AttachmentId[], sessionId: TerminalSessionId, send: () => T): T {
    const marked: AttachmentId[] = [];
    try {
      for (const id of ids) {
        writeFileSync(join(this.#root, id, marker), sessionId, { flag: 'wx', mode: 0o600 });
        marked.push(id);
      }
      const result = send();
      for (const id of marked) this.#keep(sessionId, id);
      return result;
    } catch (error) {
      for (const id of marked) {
        try {
          unlinkSync(join(this.#root, id, marker));
        } catch (failure) {
          console.error('[attachments] clearing ownership failed', failure);
        }
      }
      throw error;
    }
  }

  async close(sessionId: TerminalSessionId): Promise<void> {
    const ids = this.#sessions.get(sessionId);
    if (!ids) return;
    this.#sessions.delete(sessionId);
    await Promise.all([...ids].map((id) => this.discard(id)));
  }

  async sweep(kept: ReadonlySet<string>): Promise<void> {
    try {
      if (!(await lstat(this.#root)).isDirectory()) return;
      const directories = await readdir(this.#root, { withFileTypes: true });
      for (const directory of directories) {
        if (!directory.isDirectory() || !idPattern.test(directory.name)) continue;
        const id = directory.name;
        const owner = await this.#owner(id);
        if (owner !== undefined && kept.has(owner)) this.#keep(owner, id);
        else await this.discard(id);
      }
    } catch (error) {
      if (!gone(error)) console.error('[attachments] checking for orphaned files failed', error);
    }
  }

  async #owner(id: string): Promise<string | undefined> {
    const file = await open(
      join(this.#root, id, marker),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((error: unknown) => {
      if (!gone(error) && !(error instanceof Error && 'code' in error && error.code === 'ELOOP'))
        throw error;
      return undefined;
    });
    if (!file) return undefined;
    try {
      const info = await file.stat();
      if (info.isFile() && info.size === 36) return await file.readFile('utf8');
      return undefined;
    } finally {
      await file.close();
    }
  }

  #keep(sessionId: string, id: string): void {
    const ids = this.#sessions.get(sessionId) ?? new Set<string>();
    ids.add(id);
    this.#sessions.set(sessionId, ids);
  }

  async discard(id: string): Promise<void> {
    if (!idPattern.test(id)) return;
    const directory = join(this.#root, id);
    try {
      if (!(await lstat(this.#root)).isDirectory() || !(await lstat(directory)).isDirectory())
        return;
      const entries = await readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && (entry.name === marker || payloadPattern.test(entry.name)))
          await unlink(join(directory, entry.name));
      }
      await rmdir(directory);
    } catch (error) {
      if (!gone(error)) console.error('[attachments] removing an owned copy failed', error);
    }
  }
}

function gone(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
