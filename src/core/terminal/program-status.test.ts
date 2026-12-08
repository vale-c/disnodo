import { describe, expect, it } from 'vitest';
import type { ProgramRecord } from '@shared/terminal';
import {
  applyProgramReport,
  decideSource,
  finishedRecords,
  parseProgramReport,
  programRecordLimit,
  ProgramStatusProbes,
  withoutSource,
  type ReportWriter,
} from './program-status';

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

type Writer = Omit<ReportWriter, 'at'>;

function apply(
  bodies: readonly string[],
  records: readonly ProgramRecord[] = [],
  writer: Writer = { source: 'unverified' },
  at = 0,
) {
  return bodies.reduce((current, body) => {
    const report = parseProgramReport(body);
    return report && report.kind !== 'query'
      ? applyProgramReport(current, report, { ...writer, at })
      : current;
  }, records);
}

function parsed(bodies: readonly string[]) {
  return bodies.flatMap((body) => {
    const report = parseProgramReport(body);
    return report?.kind === 'set' ? [report.record] : [];
  });
}

describe('parseProgramReport', () => {
  it('recognizes a support query', () => {
    expect(parseProgramReport('?')).toEqual({ kind: 'query' });
  });

  it('reads each state with the keys that apply to it', () => {
    expect(parsed(['state=working:progress=40:app=cargo'])).toEqual([
      { id: '', state: 'working', progress: 40, app: 'cargo' },
    ]);
    expect(parsed(['state=blocked:kind=permission:msg=' + base64('Run rm -rf build?')])).toEqual([
      { id: '', state: 'blocked', kind: 'permission', message: 'Run rm -rf build?' },
    ]);
    expect(parsed(['state=done:kind=question:progress=10'])).toEqual([{ id: '', state: 'done' }]);
  });

  it('treats unknown kinds and out-of-range progress as absent', () => {
    expect(parsed(['state=blocked:kind=coffee:progress=101'])).toEqual([
      { id: '', state: 'blocked' },
    ]);
    expect(parsed(['state=working:progress=-1'])).toEqual([{ id: '', state: 'working' }]);
    expect(parsed(['state=working:app=has,comma'])).toEqual([{ id: '', state: 'working' }]);
  });

  it('ignores reports with no state or a state it does not know', () => {
    expect(parseProgramReport('app=codex')).toBeUndefined();
    expect(parseProgramReport('state=sleeping')).toBeUndefined();
  });

  it('skips malformed pairs but keeps the rest, the last value winning', () => {
    expect(parsed([' state = idle :novalue:Upper=x:msg=no*base64:app=one:app=two'])).toEqual([
      { id: '', state: 'idle', app: 'two' },
    ]);
  });

  it('discards a report that breaks a limit or carries unsafe text', () => {
    const rejected = [
      `state=idle:${'k'.repeat(17)}=x`,
      `state=idle:msg=${base64('first line\nsecond line')}`,
      `state=idle:msg=${base64('bell\u0007')}`,
      `state=idle:msg=${base64('c1\u0085')}`,
      'state=idle:msg=ab=c',
      'state=idle:msg=QQ=',
      `state=idle:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`,
      `state=idle:msg=${base64('x'.repeat(2049))}`,
      `state=idle:title=${base64('t'.repeat(193))}`,
      `state=idle:app=${'a'.repeat(33)}`,
      `state=idle:id=${Array.from({ length: 9 }, () => 'a').join('/')}`,
      `state=idle:id=${'s'.repeat(33)}`,
      'state=idle:id=a//b',
      `state=idle:pad=${'p'.repeat(4096)}`,
    ];
    for (const body of rejected) expect(parseProgramReport(body), body).toBeUndefined();
  });

  it('accepts base64 without padding and text up to the limits', () => {
    expect(parsed([`state=idle:title=${base64('ab').replace(/=+$/, '')}`])).toEqual([
      { id: '', state: 'idle', title: 'ab' },
    ]);
    expect(parsed([`state=idle:msg=${base64('é'.repeat(1024))}`])[0]).toMatchObject({
      message: 'é'.repeat(1024),
    });
  });
});

describe('applyProgramReport', () => {
  const agent: Writer = { source: 'agent', reporter: 'claude' };
  const unverified: Writer = { source: 'unverified', reporter: 'tail' };

  it('replaces a record completely with each report and stamps who wrote it', () => {
    expect(apply(['state=working:app=codex:progress=5', 'state=idle'], [], agent)).toEqual([
      { id: '', state: 'idle', source: 'agent', reporter: 'claude', since: 0 },
    ]);
    expect(apply(['state=idle'])).toEqual([
      { id: '', state: 'idle', source: 'unverified', since: 0 },
    ]);
  });

  it('never lets a malformed id overwrite the root record', () => {
    expect(apply(['state=working', 'state=done:id=bad id']).map((record) => record.state)).toEqual([
      'working',
    ]);
  });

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

  it('returns the same records when a report repeats what is already there', () => {
    const records = apply(['state=working:app=codex', 'state=blocked:id=startup/trust']);
    expect(apply(['state=working:app=codex', 'state=clear:id=nothing'], records)).toBe(records);
    expect(
      applyProgramReport([], { kind: 'clear', id: undefined }, { ...agent, at: 0 }),
    ).toHaveLength(0);
  });

  it('keeps the most recently updated records within the limit', () => {
    const ids = Array.from({ length: programRecordLimit + 1 }, (_, index) => `r${index}`);
    const full = apply(ids.slice(0, programRecordLimit).map((id) => `state=idle:id=${id}`));
    const touched = apply(['state=working:id=r0', `state=idle:id=${ids.at(-1)}`], full);
    expect(touched).toHaveLength(programRecordLimit);
    expect(touched.map((record) => record.id)).not.toContain('r1');
    expect(touched.map((record) => record.id)).toContain('r0');
  });

  it('keeps an unverified report with the same id from replacing the agent record', () => {
    const records = apply(['state=blocked:kind=permission'], [], agent);
    const next = apply(['state=idle'], records, unverified);
    expect(next).toEqual([
      {
        id: '',
        state: 'blocked',
        kind: 'permission',
        source: 'agent',
        reporter: 'claude',
        since: 0,
      },
      { id: '', state: 'idle', source: 'unverified', reporter: 'tail', since: 0 },
    ]);
    const again = apply(['state=done'], next, agent);
    expect(again.map((record) => [record.source, record.state])).toEqual([
      ['unverified', 'idle'],
      ['agent', 'done'],
    ]);
  });

  it('keeps an unverified clear from removing an agent record', () => {
    const records = apply(
      ['state=done', 'state=blocked:id=build', 'state=blocked:id=build/test'],
      apply(['state=error:id=build'], [], unverified),
      agent,
    );
    const afterClear = apply(['state=clear:id=build'], records, unverified);
    expect(afterClear.map((record) => `${record.source}:${record.id}`)).toEqual([
      'agent:',
      'agent:build',
      'agent:build/test',
    ]);
    const afterClearAll = apply(['state=clear'], records, unverified);
    expect(afterClearAll.map((record) => record.source)).toEqual(['agent', 'agent', 'agent']);
    expect(apply(['state=clear'], records, agent).map((record) => record.source)).toEqual([
      'unverified',
    ]);
  });

  it('applies the record limit to each source on its own', () => {
    const many = (count: number, state: string) =>
      Array.from({ length: count }, (_, index) => `state=${state}:id=r${index}`);
    const agentRecords = apply(many(programRecordLimit, 'done'), [], agent);
    const flooded = apply(many(programRecordLimit * 2, 'idle'), agentRecords, unverified);
    expect(flooded.filter((record) => record.source === 'agent')).toHaveLength(programRecordLimit);
    expect(flooded.filter((record) => record.source === 'unverified')).toHaveLength(
      programRecordLimit,
    );
    const overflowed = apply(['state=done:id=extra'], flooded, agent);
    expect(overflowed.filter((record) => record.source === 'agent')).toHaveLength(
      programRecordLimit,
    );
    expect(overflowed.filter((record) => record.source === 'unverified')).toHaveLength(
      programRecordLimit,
    );
    expect(overflowed.some((record) => record.source === 'agent' && record.id === 'r0')).toBe(
      false,
    );
  });

  it('counts a different source or reporter as a change, and an equal one as none', () => {
    const records = apply(['state=working'], [], agent);
    expect(apply(['state=working'], records, agent)).toBe(records);
    expect(apply(['state=working'], records, unverified)).not.toBe(records);
    expect(apply(['state=working'], records, { source: 'agent', reporter: 'node' })).not.toBe(
      records,
    );
    expect(apply(['state=working'], records, { source: 'agent' })).not.toBe(records);
  });

  describe('since', () => {
    const at = (body: string, records: readonly ProgramRecord[], time: number) =>
      apply([body], records, agent, time);
    const sinceOf = (records: readonly ProgramRecord[], id = '') =>
      records.find((record) => record.id === id)?.since;

    it('returns the same records, and keeps since, for an identical report at a later time', () => {
      const records = at('state=blocked:kind=permission:msg=' + base64('Run it?'), [], 100);
      const again = at('state=blocked:kind=permission:msg=' + base64('Run it?'), records, 900);
      expect(again).toBe(records);
      expect(sinceOf(again)).toBe(100);
    });

    it('keeps since when the agent says the same from another foreground job, or from none', () => {
      const body = 'state=blocked:kind=permission';
      const records = at(body, [], 100);
      const fromChild = apply([body], records, { source: 'agent', reporter: 'node' }, 500);
      expect(fromChild[0]).toMatchObject({ reporter: 'node', since: 100 });
      expect(sinceOf(apply([body], fromChild, { source: 'agent' }, 900))).toBe(100);
    });

    it('stamps a claim again when another program makes it, because the row names the program', () => {
      const records = apply(['state=done'], [], unverified, 100);
      const next = apply(['state=done'], records, { source: 'unverified', reporter: 'node' }, 900);
      expect(sinceOf(next)).toBe(900);
    });

    it('keeps since when only progress changes', () => {
      const records = at('state=working:progress=10', [], 100);
      const next = at('state=working:progress=60', records, 900);
      expect(next).not.toBe(records);
      expect(next[0]).toMatchObject({ progress: 60, since: 100 });
      expect(sinceOf(at('state=working', next, 950))).toBe(100);
    });

    it.each([
      ['a new message', 'state=done:msg=' + base64('second')],
      ['a new title', 'state=done:msg=' + base64('first') + ':title=' + base64('t')],
      ['a new state', 'state=error:msg=' + base64('first')],
    ])('stamps the record again for %s', (_name, body) => {
      const records = at('state=done:msg=' + base64('first'), [], 100);
      expect(sinceOf(at(body, records, 900))).toBe(900);
    });

    it('stamps the record again for a new blocked kind', () => {
      const records = at('state=blocked:kind=permission', [], 100);
      expect(sinceOf(at('state=blocked:kind=question', records, 900))).toBe(900);
    });

    it('stamps again when a state ends and returns, not when it is repeated', () => {
      const first = at('state=blocked', [], 100);
      const worked = at('state=working', first, 200);
      expect(sinceOf(at('state=blocked', worked, 300))).toBe(300);
    });

    it('leaves the other records as they were', () => {
      const records = at('state=done:id=b', at('state=done:id=a', [], 100), 200);
      const next = at('state=error:id=a', records, 300);
      expect([sinceOf(next, 'a'), sinceOf(next, 'b')]).toEqual([300, 200]);
    });
  });

  it('keeps at most 32 characters of the reporter', () => {
    const [record] = apply(['state=idle'], [], { source: 'unverified', reporter: 'x'.repeat(40) });
    expect(record?.reporter).toBe('x'.repeat(32));
  });

  it('keeps only plain characters of the reporter, which names itself', () => {
    const named = (reporter: string) =>
      apply(['state=idle'], [], { source: 'unverified', reporter })[0]?.reporter;
    expect(named('python3.12')).toBe('python3.12');
    expect(named('Claude Code')).toBe('Claude?Code');
    expect(named('node says "done". x')).toBe('node?says??done?.?x');
    expect(named('\u202Eedoc\u202C\x1b[31m\n')).toBe('?edoc???31m?');
    // A job whose name ends in a slash has no base name.
    expect(apply(['state=idle'], [], { source: 'unverified', reporter: '' })).toEqual([
      { id: '', state: 'idle', source: 'unverified', since: 0 },
    ]);
  });
});

describe('withoutSource', () => {
  it('removes one source and returns the same records when it has none', () => {
    const records = apply(['state=idle'], apply(['state=done:id=a'], [], { source: 'agent' }));
    expect(withoutSource(records, 'unverified').map((record) => record.source)).toEqual(['agent']);
    const onlyAgent = withoutSource(records, 'unverified');
    expect(withoutSource(onlyAgent, 'unverified')).toBe(onlyAgent);
  });
});

describe('decideSource', () => {
  const launchArgs = ['-i', '-c', 'claude; exec /bin/sh', 'disnodo-agent'];
  const spawned = ['/bin/sh', ...launchArgs];
  const decide = (patch: Partial<Parameters<typeof decideSource>[0]>) =>
    decideSource({ agent: true, launchArgs, read: spawned, ended: false, ...patch });

  it('credits the agent while the spawned process still has its arguments', () => {
    expect(decide({})).toBe('agent');
  });

  it('credits the agent when a wrapper script started the real shell with the same arguments', () => {
    expect(decide({ read: ['/bin/sh', '/opt/wrapper.sh', ...launchArgs] })).toBe('agent');
    expect(decide({ read: ['/bin/bash', '--noprofile', '--norc', '-i', ...launchArgs] })).toBe(
      'agent',
    );
  });

  it('stops crediting the agent once the launch shell replaced itself or exited', () => {
    expect(decide({ read: ['/bin/sh'] })).toBe('unverified');
    expect(decide({ read: [] })).toBe('unverified');
    expect(decide({ read: [...spawned, 'extra'] })).toBe('unverified');
    expect(decide({ read: ['/bin/sh', '-i', '-c', 'cat crafted'] })).toBe('unverified');
    expect(decide({ read: ['/bin/sh', '-i', '-c', 'cat crafted', 'disnodo-agent'] })).toBe(
      'unverified',
    );
    expect(decide({ read: 'exited' })).toBe('unverified');
  });

  it('does not vouch for a report when the read failed', () => {
    expect(decide({ read: 'unreadable' })).toBe('unverified');
  });

  it('credits no one when the launch had no arguments to recognise it by', () => {
    expect(decide({ launchArgs: [], read: ['/bin/sh'] })).toBe('unverified');
  });

  it('credits no one in a session without an agent', () => {
    expect(decide({ agent: false })).toBe('unverified');
    expect(decide({ agent: false, read: { command: spawned.join(' ') } })).toBe('unverified');
  });

  it('compares the plain last word where only ps can read the arguments', () => {
    // ps escapes what it prints: a multi-line, non-ASCII prompt never reads back as it was.
    expect(
      decide({
        read: { command: '/bin/zsh -i -c claude \\n caf\\M-C ; exec /bin/zsh disnodo-agent' },
      }),
    ).toBe('agent');
    expect(decide({ read: { command: '/bin/zsh' } })).toBe('unverified');
    expect(decide({ read: { command: '-zsh' } })).toBe('unverified');
    expect(decide({ read: { command: '/bin/sh xdisnodo-agent' } })).toBe('unverified');
    expect(decide({ read: { command: '/bin/sh disnodo-agent extra' } })).toBe('unverified');
    expect(
      decide({
        launchArgs: ['-c', 'claude\nfix it'],
        read: { command: '/bin/sh -c claude fix it' },
      }),
    ).toBe('unverified');
  });

  it('never goes back to the agent once it has ended', () => {
    expect(decide({ ended: true })).toBe('unverified');
    expect(decide({ ended: true, read: { command: spawned.join(' ') } })).toBe('unverified');
  });
});

describe('finishedRecords', () => {
  it('keeps done and error records and drops the rest', () => {
    const records = apply([
      'state=working',
      'state=done:id=a',
      'state=error:id=b',
      'state=blocked:id=c',
      'state=idle:id=d',
    ]);
    expect(finishedRecords(records).map((record) => record.id)).toEqual(['a', 'b']);
    const finished = finishedRecords(records);
    expect(finishedRecords(finished)).toBe(finished);
  });
});

describe('ProgramStatusProbes', () => {
  const queries = ['\x1b]7501;?\x1b\\', '\x1b]7501;?\x07'];

  it('finds queries with either terminator among other output', () => {
    const probes = new ProgramStatusProbes();
    expect(probes.scan(`\x1b]11;?\x07${queries[0]}\x1b[c`)).toBe(1);
    expect(probes.scan(`text${queries[1]}more${queries[0]}`)).toBe(2);
    expect(probes.scan('\x1b]7501;state=idle\x1b\\\x1b]7501;?;x\x07')).toBe(0);
  });

  it('finds a query split across chunks at any point, exactly once', () => {
    for (const query of queries) {
      for (let split = 1; split < query.length; split += 1) {
        const probes = new ProgramStatusProbes();
        const counts = [probes.scan(`a${query.slice(0, split)}`), probes.scan(query.slice(split))];
        expect(counts, JSON.stringify({ query, split })).toEqual([0, 1]);
      }
    }
  });
});
