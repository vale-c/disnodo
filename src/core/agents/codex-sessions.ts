import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Codex chooses its own session ids and takes none from us, so the id of a session Disnodo
 * started is read back from Codex's session files: `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`,
 * whose first line describes the session. Only that line is read, and only its id is kept.
 */
export interface CodexSessionQuery {
  /** `CODEX_HOME`, by default `~/.codex`. */
  readonly home: string;
  /** The folder Codex was started in. */
  readonly cwd: string;
  /** When Disnodo started it, in milliseconds. A session that began earlier is someone else's. */
  readonly since: number;
  /** Ids other sessions already hold. */
  readonly claimed: ReadonlySet<string>;
}

/** The one interactive Codex session started in `cwd` since `since`; undefined when none or several. */
export function findCodexSession(query: CodexSessionQuery): string | undefined {
  const folders = new Set([query.cwd, realPath(query.cwd)]);
  const found = new Set<string>();
  for (const file of recentRollouts(join(query.home, 'sessions'), query.since)) {
    const meta = sessionMeta(file);
    if (
      meta !== undefined &&
      folders.has(meta.cwd) &&
      meta.startedAt >= query.since &&
      !query.claimed.has(meta.id)
    ) {
      found.add(meta.id);
    }
  }
  return found.size === 1 ? [...found][0] : undefined;
}

interface SessionMeta {
  readonly id: string;
  readonly cwd: string;
  readonly startedAt: number;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The first line carries Codex's instructions too, tens of kilobytes; a line longer than this is refused. */
const maxMetaBytes = 1024 * 1024;
const day = 24 * 60 * 60 * 1000;

/**
 * Rollout files written since `since`, from the day folders that can hold them. Folders are
 * named by local date, so one day before `since` is looked at too.
 */
function recentRollouts(root: string, since: number): string[] {
  const files: string[] = [];
  for (let time = since - day; time <= Date.now() + day; time += day) {
    const date = new Date(time);
    const folder = join(
      root,
      String(date.getFullYear()),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    );
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
      const file = join(folder, name);
      try {
        // A plain file only: a symlink or a FIFO there could stall the main process on open.
        const stat = lstatSync(file);
        if (stat.isFile() && stat.mtimeMs >= since) files.push(file);
      } catch {
        // Gone since it was listed.
      }
    }
  }
  return files;
}

/** An interactive session's metadata, or undefined for anything else or anything unreadable. */
function sessionMeta(file: string): SessionMeta | undefined {
  const line = firstLine(file);
  if (line === undefined) return undefined;
  let record: unknown;
  try {
    record = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isObject(record) || record['type'] !== 'session_meta') return undefined;
  const payload = record['payload'];
  if (!isObject(payload)) return undefined;
  const { id, cwd, timestamp, originator, source } = payload;
  if (typeof id !== 'string' || !uuid.test(id)) return undefined;
  if (typeof cwd !== 'string' || typeof timestamp !== 'string') return undefined;
  // The terminal interface Disnodo runs, not `codex exec` or another client, nor a subagent it spawned.
  if (originator !== 'codex-tui') return undefined;
  if (payload['thread_source'] === 'subagent' || (isObject(source) && 'subagent' in source)) {
    return undefined;
  }
  const startedAt = Date.parse(timestamp);
  return Number.isNaN(startedAt) ? undefined : { id, cwd, startedAt };
}

function firstLine(file: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < maxMetaBytes) {
      const read = readSync(fd, buffer, 0, buffer.length, total);
      if (read === 0) return undefined;
      const end = buffer.subarray(0, read).indexOf(0x0a);
      chunks.push(Buffer.from(buffer.subarray(0, end < 0 ? read : end)));
      if (end >= 0) return Buffer.concat(chunks).toString('utf8');
      total += read;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
