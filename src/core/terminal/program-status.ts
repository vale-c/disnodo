import type { Terminal as HeadlessTerminal } from '@xterm/headless';
import type { BlockedKind, ProgramRecord, ReportedProgram, ReportSource } from '@shared/terminal';
import type { LaunchRead } from '../process/inspect';

// Program Status Protocol, OSC 7501 revision 0.4: https://www.superlogical.com/rex/docs/build/program-status

type ProgramReport =
  | { readonly kind: 'set'; readonly record: ReportedProgram }
  /** Removes the record `id` and everything beneath it; every record when `id` is undefined. */
  | { readonly kind: 'clear'; readonly id: string | undefined };

const programStatusReply =
  '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\';

export const programRecordLimit = 64;

// Spec caps: a report that breaks one is discarded whole.
const maxBodyLength = 4096 - '\x1b]7501;'.length - '\x1b\\'.length;
const maxKeyLength = 16;
const textLimits = {
  msg: { encoded: 2732, decoded: 2048 },
  title: { encoded: 256, decoded: 192 },
} as const;
const maxAppLength = 32;
const maxIdLength = 128;
const maxIdDepth = 8;

const keyPattern = /^[a-z]+$/;
const valuePattern = /^[A-Za-z0-9_.,+/=-]*$/;
const namePattern = /^[A-Za-z0-9_.+-]{1,32}$/;
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;
// eslint-disable-next-line no-control-regex
const controlCharacter = /[\u0000-\u001f\u007f-\u009f]/;
const blockedKinds: readonly string[] = ['permission', 'question', 'auth'] satisfies BlockedKind[];
const reportedStates = ['idle', 'working', 'done', 'blocked', 'error', 'clear'] as const;
type ReportedState = (typeof reportedStates)[number];
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function parseProgramReport(body: string): ProgramReport | undefined {
  if (body.length > maxBodyLength) return undefined;

  const pairs = new Map<string, string>();
  for (const pair of body.split(':')) {
    const separator = pair.indexOf('=');
    if (separator < 0) continue;
    const key = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (key.length > maxKeyLength) return undefined;
    if (!keyPattern.test(key)) continue;
    if (!valuePattern.test(value)) {
      // Skipping a malformed id would send the report to the root record instead.
      if (key === 'id') return undefined;
      continue;
    }
    pairs.set(key, value);
  }

  const state = pairs.get('state');
  if (!isReportedState(state)) return undefined;

  const rawId = pairs.get('id');
  if (rawId !== undefined && !isValidId(rawId)) return undefined;
  if (state === 'clear') return { kind: 'clear', id: rawId };

  const message = decodeText(pairs.get('msg'), textLimits.msg);
  const title = decodeText(pairs.get('title'), textLimits.title);
  const app = pairs.get('app');
  if (message === null || title === null || (app?.length ?? 0) > maxAppLength) return undefined;

  const common = {
    id: rawId ?? '',
    ...(app !== undefined && namePattern.test(app) && { app }),
    ...(title !== undefined && { title }),
    ...(message !== undefined && { message }),
  };
  const progress = parseProgress(pairs.get('progress'));
  const withProgress = progress === undefined ? {} : { progress };
  switch (state) {
    case 'working':
      return { kind: 'set', record: { ...common, state, ...withProgress } };
    case 'blocked': {
      const kind = pairs.get('kind');
      return {
        kind: 'set',
        record: { ...common, state, ...(isBlockedKind(kind) && { kind }), ...withProgress },
      };
    }
    default:
      return { kind: 'set', record: { ...common, state } };
  }
}

export interface ReportWriter {
  readonly source: ReportSource;
  readonly reporter?: string;
  readonly at: number;
}

function reporterName(job: string): string {
  return job.slice(0, 32).replace(/[^A-Za-z0-9_.+-]/g, '?');
}

export function applyProgramReport(
  records: readonly ProgramRecord[],
  report: ProgramReport,
  writer: ReportWriter,
): readonly ProgramRecord[] {
  if (report.kind === 'clear') {
    const { id } = report;
    if (id === undefined) return withoutSource(records, writer.source);
    const remaining = records.filter(
      (record) =>
        record.source !== writer.source || (record.id !== id && !record.id.startsWith(`${id}/`)),
    );
    return remaining.length === records.length ? records : remaining;
  }

  const stamped: ProgramRecord = {
    ...report.record,
    source: writer.source,
    ...(writer.reporter && { reporter: reporterName(writer.reporter) }),
    since: writer.at,
  };
  const existing = records.find(
    (candidate) => candidate.source === writer.source && candidate.id === stamped.id,
  );
  if (existing && sameRecord(existing, stamped)) return records;
  const written =
    existing && sameWords(existing, stamped) ? { ...stamped, since: existing.since } : stamped;
  const next = [...records.filter((candidate) => candidate !== existing), written];
  const own = next.filter((candidate) => candidate.source === writer.source);
  if (own.length <= programRecordLimit) return next;
  const dropped = new Set(own.slice(0, own.length - programRecordLimit));
  return next.filter((candidate) => !dropped.has(candidate));
}

function withoutSource(
  records: readonly ProgramRecord[],
  source: ReportSource,
): readonly ProgramRecord[] {
  const remaining = records.filter((record) => record.source !== source);
  return remaining.length === records.length ? records : remaining;
}

/** A wrapper script runs as `interpreter script <arguments>`, so only the end is compared; `ps` prints them joined and escaped, so there only the plain last word is. */
export function decideSource(launchArgs: readonly string[], read: LaunchRead): ReportSource {
  if (read === 'exited' || read === 'unreadable' || launchArgs.length === 0) return 'unverified';
  if ('command' in read) {
    const last = launchArgs.at(-1) ?? '';
    if (!/^[\w.-]+$/.test(last)) return 'unverified';
    return read.command.endsWith(` ${last}`) ? 'agent' : 'unverified';
  }
  if (read.length < launchArgs.length) return 'unverified';
  const tail = read.slice(read.length - launchArgs.length);
  return tail.every((arg, i) => arg === launchArgs[i]) ? 'agent' : 'unverified';
}

export function finishedRecords(records: readonly ProgramRecord[]): readonly ProgramRecord[] {
  const finished = records.filter((record) => record.state === 'done' || record.state === 'error');
  return finished.length === records.length ? records : finished;
}

export function unfinishedAgentState(
  records: readonly ProgramRecord[],
): 'working' | 'blocked' | undefined {
  for (const record of records.toReversed()) {
    if (record.source === 'agent' && (record.state === 'working' || record.state === 'blocked')) {
      return record.state;
    }
  }
  return undefined;
}

const probes = ['\x1b]7501;?\x1b\\', '\x1b]7501;?\x07'];

/** Scanned in raw output so the reply beats the renderer's answer to the device-attributes query that follows; otherwise Claude Code treats the protocol as unsupported. */
export class ProgramStatusProbes {
  #carry = '';

  scan(chunk: string): number {
    const text = this.#carry + chunk;
    let count = 0;
    for (const probe of probes) {
      for (let at = text.indexOf(probe); at >= 0; at = text.indexOf(probe, at + probe.length)) {
        count += 1;
      }
    }
    this.#carry = pendingProbe(text);
    return count;
  }
}

function pendingProbe(text: string): string {
  const longest = Math.max(...probes.map((probe) => probe.length)) - 1;
  for (let length = Math.min(longest, text.length); length > 0; length -= 1) {
    const suffix = text.slice(text.length - length);
    if (probes.some((probe) => probe.length > length && probe.startsWith(suffix))) return suffix;
  }
  return '';
}

function isValidId(id: string): boolean {
  if (id.length > maxIdLength) return false;
  const segments = id.split('/');
  return segments.length <= maxIdDepth && segments.every((segment) => namePattern.test(segment));
}

/** Null when the report must be discarded. */
function decodeText(
  encoded: string | undefined,
  limits: { readonly encoded: number; readonly decoded: number },
): string | undefined | null {
  if (encoded === undefined) return undefined;
  if (encoded.length > limits.encoded) return null;
  if (!base64Pattern.test(encoded)) return null;
  const unpadded = encoded.replace(/=+$/, '');
  if (
    unpadded.length % 4 === 1 ||
    (unpadded.length !== encoded.length && encoded.length % 4 !== 0)
  ) {
    return null;
  }
  const bytes = Buffer.from(unpadded, 'base64');
  if (bytes.length > limits.decoded) return null;
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return null;
  }
  return controlCharacter.test(text) ? null : text;
}

function parseProgress(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d{1,3}$/.test(value)) return undefined;
  const progress = Number(value);
  return progress <= 100 ? progress : undefined;
}

function isReportedState(value: string | undefined): value is ReportedState {
  return reportedStates.some((state) => state === value);
}

function isBlockedKind(value: string | undefined): value is BlockedKind {
  return value !== undefined && blockedKinds.includes(value);
}

function sameRecord(a: ProgramRecord, b: ProgramRecord): boolean {
  return sameWords(a, b) && a.reporter === b.reporter && progressOf(a) === progressOf(b);
}

/** Progress is left out: a program may report it often with nothing new to say. So is the job behind the agent's report, which is not printed. */
function sameWords(a: ProgramRecord, b: ProgramRecord): boolean {
  return (
    a.id === b.id &&
    a.source === b.source &&
    (a.source === 'agent' || a.reporter === b.reporter) &&
    a.state === b.state &&
    a.app === b.app &&
    a.title === b.title &&
    a.message === b.message &&
    kindOf(a) === kindOf(b)
  );
}

function kindOf(record: ProgramRecord): BlockedKind | undefined {
  return record.state === 'blocked' ? record.kind : undefined;
}

function progressOf(record: ProgramRecord): number | undefined {
  return record.state === 'working' || record.state === 'blocked' ? record.progress : undefined;
}

const foregroundCheckMs = 1_000;
const probeReplyIntervalMs = 100;

export interface ForegroundJob {
  readonly name: string;
  readonly group?: number;
  /** Nearest first; missing without procfs, or once the leader has exited. */
  readonly ancestorGroups?: readonly number[];
}

interface ProgramStatusHost {
  readonly changed: (programs: readonly ProgramRecord[]) => void;
  readonly foregroundJob: () => ForegroundJob | undefined;
  readonly source: () => ReportSource;
  readonly agentEnded: (during: 'working' | 'blocked') => void;
  readonly reply: (text: string) => void;
}

/**
 * Unfinished records end with the program that made them: when the terminal's process exits, a
 * new shell prompt starts (OSC 133;A), or the reporting job loses the terminal to one it did not
 * start. A child the reporter hands the terminal to does not end them. When the dropped records
 * are the agent's, the host decides from the launch process whether the agent ended.
 */
export class ProgramStatus {
  readonly #host: ProgramStatusHost;
  readonly #probes = new ProgramStatusProbes();
  #records: readonly ProgramRecord[] = [];
  #reporter: ForegroundJob | undefined;
  #lastReply = -Infinity;
  #foregroundCheck: NodeJS.Timeout | undefined;
  #terminalExited = false;

  constructor(terminal: HeadlessTerminal, host: ProgramStatusHost) {
    this.#host = host;
    terminal.parser.registerOscHandler(7501, (body) => {
      const report = parseProgramReport(body);
      if (report) {
        // Without a job, the reporter has just exited and the shell has the terminal again.
        const job = host.foregroundJob();
        let records = this.#records;
        if (job !== undefined && this.#belongsToReporter(job) === false) {
          records = this.#finished(records);
          this.#reporter = job;
        }
        const next = applyProgramReport(records, report, {
          source: host.source(),
          at: Date.now(),
          ...(job !== undefined && { reporter: job.name }),
        });
        // xterm parses a write later, so a report can arrive after the process that wrote it exited.
        this.#set(this.#terminalExited ? finishedRecords(next) : next);
      }
      return true;
    });
    terminal.parser.registerOscHandler(133, (body) => {
      if (body === 'A' || body.startsWith('A;')) this.programExited();
      return false;
    });
    terminal.parser.registerEscHandler({ final: 'c' }, () => {
      this.#set(withoutSource(this.#records, host.source()));
      return false;
    });
  }

  scan(chunk: string): void {
    if (this.#probes.scan(chunk) === 0) return;
    const now = performance.now();
    if (now - this.#lastReply < probeReplyIntervalMs) return;
    this.#lastReply = now;
    this.#host.reply(programStatusReply);
  }

  programExited(): void {
    this.#set(this.#finished(this.#records));
  }

  terminalExited(): void {
    this.#terminalExited = true;
    this.programExited();
  }

  dispose(): void {
    clearInterval(this.#foregroundCheck);
  }

  #finished(records: readonly ProgramRecord[]): readonly ProgramRecord[] {
    const kept = finishedRecords(records);
    if (kept === records) return records;
    const during = unfinishedAgentState(records);
    if (during !== undefined) this.#host.agentEnded(during);
    return kept;
  }

  #set(records: readonly ProgramRecord[]): void {
    if (records === this.#records) return;
    this.#records = records;
    this.#host.changed(records);
    const unfinished = finishedRecords(records) !== records;
    const working = records.some((record) => record.state === 'working');
    if (unfinished && (this.#reporter !== undefined || working)) {
      this.#foregroundCheck ??= setInterval(() => {
        this.#check();
      }, foregroundCheckMs);
    } else if (!unfinished) {
      clearInterval(this.#foregroundCheck);
      this.#foregroundCheck = undefined;
      this.#reporter = undefined;
    }
  }

  #check(): void {
    if (this.#reporter === undefined) return;
    const job = this.#host.foregroundJob();
    if (job === undefined || this.#belongsToReporter(job) === false) this.programExited();
  }

  /** Whether `job` is the reporter or runs under it; undefined when procfs cannot tell. */
  #belongsToReporter(job: ForegroundJob): boolean | undefined {
    const reporter = this.#reporter;
    if (reporter === undefined) return false;
    if (job.group === undefined || reporter.group === undefined) return job.name === reporter.name;
    if (job.group === reporter.group) return true;
    return job.ancestorGroups?.includes(reporter.group);
  }
}
