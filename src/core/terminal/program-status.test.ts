import { describe, expect, it } from 'vitest';
import type { ProgramRecord } from '@shared/terminal';
import {
  applyProgramReport,
  decideSource,
  parseProgramReport,
  programRecordLimit,
  ProgramStatusProbes,
  type ReportWriter,
} from './program-status';

// Reports arrive in terminal output, which any program in the terminal can write: these tests
// guard what such a program can and cannot make Disnodo show.

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

type Writer = Omit<ReportWriter, 'at'>;
const agent: Writer = { source: 'agent', reporter: 'claude' };
const unverified: Writer = { source: 'unverified', reporter: 'tail' };

function apply(
  bodies: readonly string[],
  records: readonly ProgramRecord[] = [],
  writer: Writer = unverified,
  at = 0,
) {
  return bodies.reduce((current, body) => {
    const report = parseProgramReport(body);
    return report ? applyProgramReport(current, report, { ...writer, at }) : current;
  }, records);
}

describe('parseProgramReport', () => {
  it('reads a report and drops keys that do not fit it', () => {
    const report = parseProgramReport(
      'state=blocked:kind=permission:app=cargo:progress=101:msg=' + base64('Run rm -rf build?'),
    );
    expect(report).toEqual({
      kind: 'set',
      record: {
        id: '',
        state: 'blocked',
        kind: 'permission',
        app: 'cargo',
        message: 'Run rm -rf build?',
      },
    });
    expect(parseProgramReport('state=sleeping')).toBeUndefined();
  });

  it('discards a report that breaks a limit or carries unsafe text', () => {
    const rejected = [
      `state=idle:msg=${base64('first line\nsecond line')}`,
      `state=idle:msg=${base64('bell\u0007')}`,
      `state=idle:msg=${base64('c1\u0085')}`,
      `state=idle:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`,
      `state=idle:msg=${base64('x'.repeat(2049))}`,
      `state=idle:id=${'s'.repeat(33)}`,
      'state=idle:id=a//b',
      `state=idle:pad=${'p'.repeat(4096)}`,
    ];
    for (const body of rejected) expect(parseProgramReport(body), body).toBeUndefined();
  });
});

describe('applyProgramReport', () => {
  it('clears a record together with the records beneath it', () => {
    const records = apply([
      'state=idle',
      'state=working:id=build',
      'state=blocked:id=build/test',
      'state=working:id=buildx',
    ]);
    expect(apply(['state=clear:id=build'], records).map((record) => record.id)).toEqual([
      '',
      'buildx',
    ]);
    expect(apply(['state=clear'], records)).toEqual([]);
  });

  it('never lets an unverified program replace or clear what the agent reported', () => {
    const records = apply(['state=blocked:kind=permission', 'state=working:id=build'], [], agent);
    const spoofed = apply(
      ['state=done', 'state=clear:id=build', 'state=clear'],
      records,
      unverified,
    );
    expect(spoofed.map((record) => `${record.source}:${record.id}:${record.state}`)).toEqual([
      'agent::blocked',
      'agent:build:working',
    ]);
  });

  it('caps each source on its own, so a flood cannot push out the agent', () => {
    const many = (count: number, state: string) =>
      Array.from({ length: count }, (_, index) => `state=${state}:id=r${index}`);
    const agentRecords = apply(many(programRecordLimit, 'done'), [], agent);
    const flooded = apply(many(programRecordLimit * 2, 'idle'), agentRecords, unverified);
    const count = (source: string) => flooded.filter((record) => record.source === source).length;
    expect([count('agent'), count('unverified')]).toEqual([programRecordLimit, programRecordLimit]);
    // The least recently updated record goes first.
    expect(flooded.some((record) => record.source === 'unverified' && record.id === 'r0')).toBe(
      false,
    );
  });

  it('keeps since while the words stay the same, and stamps it again when they change', () => {
    const sinceOf = (records: readonly ProgramRecord[]) => records[0]?.since;
    const asked = apply(['state=blocked:kind=permission:msg=' + base64('Run it?')], [], agent, 100);
    expect(
      apply(['state=blocked:kind=permission:msg=' + base64('Run it?')], asked, agent, 900),
    ).toBe(asked);
    const working = apply(['state=working:progress=10'], [], agent, 100);
    expect(sinceOf(apply(['state=working:progress=60'], working, agent, 900))).toBe(100);
    expect(sinceOf(apply(['state=blocked:kind=question'], asked, agent, 900))).toBe(900);
  });

  it('shows only plain characters of the reporter name', () => {
    const [record] = apply(['state=idle'], [], {
      source: 'unverified',
      reporter: '‮edoc‬\x1b[31m\n' + 'x'.repeat(40),
    });
    expect(record?.reporter).toMatch(/^[A-Za-z0-9_.+?-]{32}$/);
  });
});

describe('decideSource', () => {
  const launchArgs = ['-i', '-c', 'claude; exec /bin/sh', 'disnodo-agent'];

  it('credits the agent only while its launch shell still has the launch arguments', () => {
    expect(decideSource(launchArgs, ['/bin/sh', ...launchArgs])).toBe('agent');
    expect(decideSource(launchArgs, ['/bin/sh', '/opt/wrapper.sh', ...launchArgs])).toBe('agent');
    expect(decideSource(launchArgs, ['/bin/sh'])).toBe('unverified');
    expect(decideSource(launchArgs, ['/bin/sh', ...launchArgs, 'extra'])).toBe('unverified');
    expect(decideSource(launchArgs, ['/bin/sh', '-i', '-c', 'cat crafted', 'disnodo-agent'])).toBe(
      'unverified',
    );
    expect(decideSource(launchArgs, 'exited')).toBe('unverified');
    expect(decideSource(launchArgs, 'unreadable')).toBe('unverified');
    expect(decideSource([], ['/bin/sh'])).toBe('unverified');
  });

  it('compares the plain last word where only ps can read the arguments', () => {
    const ps = (command: string) => decideSource(launchArgs, { command });
    expect(ps('/bin/zsh -i -c claude \\n caf\\M-C ; exec /bin/zsh disnodo-agent')).toBe('agent');
    expect(ps('/bin/sh xdisnodo-agent')).toBe('unverified');
    expect(ps('/bin/sh disnodo-agent extra')).toBe('unverified');
    expect(decideSource(['-c', 'claude\nfix it'], { command: '/bin/sh -c claude fix it' })).toBe(
      'unverified',
    );
  });
});

describe('ProgramStatusProbes', () => {
  it('counts each query once, with either terminator, even split across chunks', () => {
    const queries = ['\x1b]7501;?\x1b\\', '\x1b]7501;?\x07'];
    expect(new ProgramStatusProbes().scan(`text${queries[1]}more${queries[0]}\x1b[c`)).toBe(2);
    for (const query of queries) {
      for (let split = 1; split < query.length; split += 1) {
        const probes = new ProgramStatusProbes();
        const counts = [probes.scan(`a${query.slice(0, split)}`), probes.scan(query.slice(split))];
        expect(counts, JSON.stringify({ query, split })).toEqual([0, 1]);
      }
    }
  });
});
