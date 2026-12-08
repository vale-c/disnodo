import type { BlockedKind, ProgramRecord, ReportedProgram, ReportSource } from '@shared/terminal';
import type { LaunchRead } from '../process/inspect';

/**
 * The Program Status Protocol (OSC 7501, revision 0.4): programs report
 * whether they are idle, working, blocked on the user, done or failed, and the
 * terminal keeps the last report per record. Spec:
 * https://www.superlogical.com/rex/docs/build/program-status
 */

/** A parsed report body, the text between `OSC 7501;` and the terminator. */
export type ProgramReport =
  | { readonly kind: 'query' }
  | { readonly kind: 'set'; readonly record: ReportedProgram }
  /** Removes the record `id` and everything beneath it; every record when `id` is undefined. */
  | { readonly kind: 'clear'; readonly id: string | undefined };

/** The reply to a support query. It lists exactly the spec's defaults, so it repeats them. */
export const programStatusReply =
  '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\';

/** Per terminal and source. The spec allows 64 to 256. */
export const programRecordLimit = 64;

// Hard caps from the spec. A report that breaks one is discarded whole.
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
const segmentPattern = /^[A-Za-z0-9_.+-]{1,32}$/;
const appPattern = /^[A-Za-z0-9_.+-]{1,32}$/;
const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;
// C0, DEL and C1 controls, newline and tab included.
// eslint-disable-next-line no-control-regex
const controlCharacter = /[\u0000-\u001f\u007f-\u009f]/;
const blockedKinds: readonly string[] = ['permission', 'question', 'auth'] satisfies BlockedKind[];
const reportedStates = ['idle', 'working', 'done', 'blocked', 'error', 'clear'] as const;
type ReportedState = (typeof reportedStates)[number];
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Parses a report body, or returns undefined when the spec says to ignore it. */
export function parseProgramReport(body: string): ProgramReport | undefined {
  if (body === '?') return { kind: 'query' };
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
      // Any other malformed pair is skipped; the rest of the report still counts.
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
    ...(app !== undefined && appPattern.test(app) && { app }),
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
  /** Absent when the terminal's own program had it. */
  readonly reporter?: string;
  /** When the report arrived, in epoch ms. */
  readonly at: number;
}

export const reporterLimit = 32;

/** The job chooses its own name, so only plain characters stay. */
export function reporterName(job: string): string {
  return job.slice(0, reporterLimit).replace(/[^A-Za-z0-9_.+-]/g, '?');
}

/** Returns the same array when nothing changed. */
export function applyProgramReport(
  records: readonly ProgramRecord[],
  report: Exclude<ProgramReport, { kind: 'query' }>,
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

export function withoutSource(
  records: readonly ProgramRecord[],
  source: ReportSource,
): readonly ProgramRecord[] {
  const remaining = records.filter((record) => record.source !== source);
  return remaining.length === records.length ? records : remaining;
}

/**
 * Credits a report to the agent while the spawned process still ends with its
 * launch arguments. A wrapper script runs as `interpreter script <arguments>`,
 * so only the end is compared. Where only `ps` can read the arguments, it
 * prints them joined and escaped, so only the launch's last word, a plain
 * marker, is compared. A read that cannot decide credits no one.
 */
export function decideSource(session: {
  readonly agent: boolean;
  readonly launchArgs: readonly string[];
  readonly read: LaunchRead;
  readonly ended: boolean;
}): ReportSource {
  if (!session.agent || session.ended) return 'unverified';
  const { read, launchArgs } = session;
  if (read === 'exited' || read === 'unreadable' || launchArgs.length === 0) return 'unverified';
  if ('command' in read) {
    // ps prints arguments joined and escaped, so only a plain last word can be compared.
    const last = launchArgs.at(-1) ?? '';
    if (!/^[\w.-]+$/.test(last)) return 'unverified';
    return read.command.endsWith(` ${last}`) ? 'agent' : 'unverified';
  }
  if (read.length < launchArgs.length) return 'unverified';
  const tail = read.slice(read.length - launchArgs.length);
  return tail.every((arg, i) => arg === launchArgs[i]) ? 'agent' : 'unverified';
}

/**
 * What survives the program that made the reports going away (its process
 * exiting or a new shell prompt): finished work, done or error, only.
 */
export function finishedRecords(records: readonly ProgramRecord[]): readonly ProgramRecord[] {
  const finished = records.filter((record) => record.state === 'done' || record.state === 'error');
  return finished.length === records.length ? records : finished;
}

/** The state the agent's last unfinished record is in, if it has one. */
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

/**
 * Finds support queries in raw output as it arrives, before any consumer sees
 * it. Answering here, ahead of forwarding the output, guarantees the reply
 * reaches the program before the renderer's answer to the device-attributes
 * query a program sends right after; Claude Code treats the protocol as
 * unsupported otherwise.
 */
export class ProgramStatusProbes {
  /** The end of the previous chunk when it could be the start of a query. */
  #carry = '';

  /** Counts the complete queries this chunk finishes. */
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

/** The longest suffix of `text` that is a proper prefix of a query. */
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
  return segments.length <= maxIdDepth && segments.every((segment) => segmentPattern.test(segment));
}

/** Decoded text, undefined when absent, or null when the report must be discarded. */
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

/** Never compares `since`: it says when a record changed, not what it holds. */
function sameRecord(a: ProgramRecord, b: ProgramRecord): boolean {
  return sameWords(a, b) && a.reporter === b.reporter && progressOf(a) === progressOf(b);
}

/**
 * What a request reads as. Progress is left out, because a program may report it often with
 * nothing new to say. So is the job behind the agent's report: it is not printed, and a child
 * of the agent, or no job at all once the agent has exited, can deliver the same words.
 */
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
