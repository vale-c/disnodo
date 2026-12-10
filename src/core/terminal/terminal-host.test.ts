import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flowHighWatermark, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { exists } from '../process/inspect';
import { openDatabase } from '../storage/database';
import { Catalog } from '../workspace/catalog';
import { KeptSessions, type KeptSessionStore, type PastSessionInfo } from './kept-sessions';
import { type CreateTerminalOptions, TerminalHost, terminalEnvironment } from './terminal-host';
import type { TerminalSession, TerminalSink } from './terminal-session';

const workspaceId = 'test-workspace' as WorkspaceId;
const size = { cols: 80, rows: 24 };

const hosts: TerminalHost[] = [];
let host: TerminalHost;

function createHost(options: { readonly keptSessions?: KeptSessionStore } = {}): TerminalHost {
  const created = new TerminalHost({
    baseEnv: { ...process.env, PS1: '$ ' },
    platform: 'linux',
    ...options,
  });
  hosts.push(created);
  return created;
}

beforeEach(() => {
  host = createHost();
});

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((created) => created.shutdown({ graceMs: 200 })));
});

function launch(
  command?: CreateTerminalOptions['command'],
  options: Partial<CreateTerminalOptions> = {},
): TerminalSession {
  const { id } = host.create({
    workspaceId,
    cwd: tmpdir(),
    size,
    ...(command && { command }),
    ...options,
  });
  return host.get(id)!;
}

class Recorder implements TerminalSink {
  snapshot: string | undefined;
  output = '';
  exitStatus: TerminalExit | undefined;
  readonly events: string[] = [];
  autoAck: ((chars: number) => void) | undefined;

  reset(snapshot: string): void {
    this.snapshot = snapshot;
    this.events.push('reset');
  }

  data(chunk: string): void {
    this.output += chunk;
    this.events.push('data');
    this.autoAck?.(chunk.length);
  }

  exit(exit: TerminalExit): void {
    this.exitStatus = exit;
    this.events.push('exit');
  }
}

async function until(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await sleep(20);
  }
}

function processesMatching(pattern: string): string[] {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    // pgrep exits 1 when nothing matches.
    return [];
  }
}

const sh = (script: string) => ({ file: '/bin/sh', args: ['-c', script] });
const shell = { file: '/bin/sh', args: [] };
/** OSC 7501 for sh's printf; \134 is the backslash that ends the sequence. */
const report = (body: string) => `\\033]7501;${body}\\033\\134`;
const programs = () => host.list()[0]?.programs;
const seen = (recorder: Recorder) =>
  ((recorder.snapshot ?? '') + recorder.output).replace(/\s+/g, ' ');

async function replayed(snapshot: string, cols: number, rows: number): Promise<HeadlessTerminal> {
  const replay = new HeadlessTerminal({ cols, rows, scrollback: 5_000, allowProposedApi: true });
  await new Promise<void>((resolve) => {
    replay.write(snapshot, resolve);
  });
  return replay;
}

describe('TerminalHost', () => {
  it('streams output and reports the exit status', async () => {
    const session = launch(sh('echo hello-$((6*7)); exit 3'));
    const sink = new Recorder();
    session.attach(sink);
    await until(() => sink.exitStatus !== undefined);
    expect(sink.snapshot! + sink.output).toContain('hello-42');
    expect(sink.exitStatus).toEqual({ exitCode: 3, signal: null });
    expect(host.list()[0]?.status).toEqual({ kind: 'exited', exitCode: 3, signal: null });
  });

  it('keeps pasted text inside the paste, whatever it holds', async () => {
    // Nested, the end marker survives a single removal: ESC [ 2 0 ESC [ 2 0 1 ~ 1 ~.
    const hostile = 'a\x1b[20\x1b[201~1~b\r\x15c\x03\nd';
    // ESC only opens and closes the paste; no carriage return or other control key gets through.
    const delivered = '\x1b[200~a[20[201~1~b\nc\nd\x1b[201~';
    const session = launch(
      sh(
        `stty raw -echo; printf '\\033[?2004h'; head -c ${Buffer.byteLength(delivered)} | od -An -tx1`,
      ),
    );
    const sink = new Recorder();
    session.attach(sink);
    await sleep(300);
    session.paste(hostile, false);
    await until(() => sink.exitStatus !== undefined);
    expect(seen(sink)).toContain(
      Buffer.from(delivered).toString('hex').replace(/(..)/g, '$1 ').trim(),
    );
  });

  it('passes binary input through byte for byte', async () => {
    const session = launch(sh('stty raw -echo; head -c 3 | od -An -tx1'));
    const sink = new Recorder();
    session.attach(sink);
    await sleep(200);
    // A legacy mouse report byte above 0x7f; as text it would be sent as UTF-8 (c2 85).
    session.write(Buffer.from([0x41, 0x85, 0x42]));
    await until(() => sink.exitStatus !== undefined);
    // od spaces its columns differently on Linux and macOS.
    expect(seen(sink)).toContain('41 85 42');
  });

  it('replays the screen to a new attachment and stops feeding a detached one', async () => {
    const session = launch(sh('sh'));
    const first = new Recorder();
    const firstAttachment = session.attach(first);
    session.write('echo before-$((1+1))\r');
    await until(() => first.output.includes('before-2'));

    firstAttachment.detach();
    const second = new Recorder();
    session.attach(second);
    await until(() => second.snapshot !== undefined);
    expect(second.snapshot).toContain('before-2');

    const outputBefore = first.output;
    session.write('echo after-$((2+1))\r');
    await until(() => second.output.includes('after-3'));
    expect(first.output).toBe(outputBefore);
  });

  it('neither loses nor duplicates output produced while attaching', async () => {
    // One write per line keeps output flowing while the second consumer attaches.
    const session = launch(sh('seq 1 3000 | while read n; do echo "$n"; done; sleep 5'), {
      size: { cols: 40, rows: 10 },
    });
    const early = new Recorder();
    early.autoAck = session.attach(early).ack;
    await until(() => early.output.includes('\n100\r'));

    const late = new Recorder();
    late.autoAck = session.attach(late).ack;
    await until(() => early.output.includes('\n3000\r'));
    await until(() => (late.snapshot ?? '').includes('3000') || late.output.includes('3000'));

    const replay = await replayed((late.snapshot ?? '') + late.output, 40, 10);
    const lines: string[] = [];
    for (let i = 0; i < replay.buffer.active.length; i++) {
      const text = replay.buffer.active.getLine(i)?.translateToString(true).trim();
      if (text) lines.push(text);
    }
    expect(lines).toEqual(Array.from({ length: 3000 }, (_, i) => String(i + 1)));
    expect(late.events[0]).toBe('reset');
    replay.dispose();
  });

  it('pauses the process while a consumer falls behind, bounding buffered output', async () => {
    const session = launch(sh('yes'));
    const slow = new Recorder();
    const attachment = session.attach(slow);

    await until(() => slow.output.length > flowHighWatermark);
    await sleep(300);
    const plateau = slow.output.length;
    await sleep(300);
    expect(slow.output.length).toBe(plateau);
    expect(plateau).toBeLessThan(flowHighWatermark + 256 * 1024);

    attachment.ack(slow.output.length);
    await until(() => slow.output.length > plateau + flowHighWatermark / 2);
  });

  it('closing a session hangs up its process', async () => {
    const { info } = launch(sh('sleep 60'));
    if (info.status.kind !== 'running') throw new Error('expected a running session');
    const { pid } = info.status;
    void host.close(info.id);
    expect(host.list()).toEqual([]);
    await until(() => !exists(pid));
  });

  it('shuts down only once every process has exited, killing those that ignore the hangup', async () => {
    const pids: number[] = [];
    for (const command of [sh('sleep 60'), sh("trap '' HUP; exec sleep 60")]) {
      const { info } = launch(command);
      if (info.status.kind !== 'running') throw new Error('expected a running session');
      pids.push(info.status.pid);
    }
    await sleep(200);
    await host.shutdown({ graceMs: 300 });
    expect(host.list()).toEqual([]);
    expect(pids.map(exists)).toEqual([false, false]);
  });

  it('ends everything a session started at shutdown, even what ignores signals or left its session', async () => {
    const tag = String(Math.random()).slice(2, 8);
    const sleepers = () => processesMatching(`^sleep 6[123]\\.${tag}$`);
    // Ignores hangup and TERM; ignores hangup; runs in a session of its own, as Codex's commands do.
    launch(
      sh(
        `(trap '' HUP TERM; exec sleep 61.${tag}) & nohup sleep 62.${tag} >/dev/null 2>&1 & ` +
          `'${process.execPath}' -e "require('node:child_process').spawn('sleep', ['63.${tag}'], { detached: true, stdio: 'ignore' }); setInterval(() => {}, 1e6)"`,
      ),
    );
    await until(() => sleepers().length === 3);
    await host.shutdown({ graceMs: 300 });
    expect(sleepers()).toEqual([]);
  });

  it('ends at close the job a shell left when it exited', async () => {
    const tag = String(Math.random()).slice(2, 8);
    const { info } = launch(sh(`nohup sleep 64.${tag} >/dev/null 2>&1 & sleep 0.3; exit 0`));
    await until(() => host.list()[0]?.status.kind === 'exited');
    expect(processesMatching(`^sleep 64\\.${tag}$`)).toHaveLength(1);
    expect(await host.close(info.id)).toBe(true);
    expect(processesMatching(`^sleep 64\\.${tag}$`)).toEqual([]);
  });

  it('quits only once a close under way has ended what it started', async () => {
    const tag = String(Math.random()).slice(2, 8);
    const { info } = launch(sh(`trap '' HUP TERM; exec sleep 65.${tag}`));
    await until(() => processesMatching(`^sleep 65\\.${tag}$`).length === 1);
    void host.close(info.id);
    await host.shutdown({ graceMs: 300 });
    expect(processesMatching(`^sleep 65\\.${tag}$`)).toEqual([]);
  });

  it('names the foreground job only while one runs in the shell', async () => {
    const session = launch(shell);
    await until(async () => (await session.foregroundJob()) === undefined);
    expect(await host.runningJobs()).toEqual([]);
    session.write('sleep 30\r');
    await until(async () => (await session.foregroundJob()) === 'sleep');
    expect(await host.runningJobs()).toEqual(['sleep']);
    session.write('\x03');
    await until(async () => (await session.foregroundJob()) === undefined);
  });

  it('treats a shell started through a wrapper as idle', async () => {
    // env execs sh in place, so the process is named "sh", not "env".
    const session = launch({ file: '/usr/bin/env', args: ['sh', '-i'] });
    await sleep(300);
    expect(await session.foregroundJob()).toBeUndefined();
  });

  it('rejects a working directory that does not exist', () => {
    expect(() => host.create({ workspaceId, cwd: '/definitely/not/here', size })).toThrow(
      /Not a directory/,
    );
  });
});

describe('reattaching', () => {
  const attachLate = async (session: TerminalSession, ready: Recorder): Promise<Recorder> => {
    await until(() => ready.output.includes('ready'));
    const late = new Recorder();
    session.attach(late);
    await until(() => late.snapshot !== undefined);
    return late;
  };

  it('restores the screen and the modes a full-screen program set', async () => {
    const program = [
      // Alternate screen, truecolor text, wide characters.
      '\\033[?1049h\\033[H\\033[38;2;255;100;0mtruecolor\\033[0m 漢字🙂',
      // Application cursor keys, bracketed paste, SGR mouse reporting, focus events.
      '\\033[?1h\\033[?2004h\\033[?1000h\\033[?1006h\\033[?1004h',
      // Hidden cursor and a steady bar cursor.
      '\\033[?25l\\033[6 q',
    ].join('');
    const session = launch(sh(`printf '${program}'; echo; echo ready; sleep 30`), {
      size: { cols: 40, rows: 10 },
    });
    const first = new Recorder();
    session.attach(first);
    const late = await attachLate(session, first);
    const replay = await replayed(late.snapshot!, 40, 10);

    expect(replay.buffer.active.type).toBe('alternate');
    const line = replay.buffer.active.getLine(0)!;
    expect(line.translateToString(true)).toBe('truecolor 漢字🙂');
    const cell = line.getCell(0)!;
    expect([cell.isFgRGB(), cell.getFgColor()]).toEqual([true, 0xff6400]);
    expect(replay.modes).toMatchObject({
      applicationCursorKeysMode: true,
      bracketedPasteMode: true,
      mouseTrackingMode: 'vt200',
      sendFocusMode: true,
    });
    // Modes xterm keeps private: how mouse reports are encoded and how the cursor looks.
    expect(late.snapshot).toContain('\x1b[?1006h');
    expect(late.snapshot).toContain('\x1b[?25l');
    expect(late.snapshot).toContain('\x1b[6 q');
    replay.dispose();
  });

  it('forgets modes the program turned off', async () => {
    const session = launch(
      sh(
        `printf '\\033[?1006h\\033[?25l\\033[6 q\\033[?1006l\\033[?25h\\033[0 q'; echo ready; sleep 30`,
      ),
      { size: { cols: 40, rows: 10 } },
    );
    const first = new Recorder();
    session.attach(first);
    const late = await attachLate(session, first);
    for (const restored of ['\x1b[?1006h', '\x1b[?25l', '\x1b[6 q']) {
      expect(late.snapshot).not.toContain(restored);
    }
  });
});

describe('program status', () => {
  const agentSession = (script: string) =>
    launch(
      { file: '/bin/sh', args: ['-i', '-c', `${script}; exec /bin/sh`, 'disnodo-agent'] },
      { agent: 'claude' },
    );

  it('keeps what a program reports and drops its unfinished records when it exits', async () => {
    const before = Date.now();
    launch(
      sh(
        `printf '${report('state=working:app=agent')}${report('state=done:id=build')}'; sleep 0.5`,
      ),
    );
    await until(() => programs()?.length === 2);
    expect(programs()).toMatchObject([
      { id: '', state: 'working', app: 'agent' },
      { id: 'build', state: 'done' },
    ]);
    for (const record of programs() ?? []) {
      expect(record.since).toBeGreaterThanOrEqual(before);
      expect(record.since).toBeLessThanOrEqual(Date.now());
    }
    await until(() => host.list()[0]?.status.kind === 'exited');
    expect(programs()).toMatchObject([{ id: 'build', state: 'done' }]);
  });

  it('drops what a killed agent reported once the shell has the foreground again', async () => {
    const session = launch(shell);
    session.write(
      `sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 0.4; kill -9 $$'\r`,
    );
    await until(() => programs()?.length === 1);
    expect(programs()).toMatchObject([{ id: '', state: 'blocked', kind: 'permission' }]);
    await until(() => programs()?.length === 0);
    expect(host.list()[0]?.status.kind).toBe('running');
    expect(host.list()[0]?.endedDuring).toBeUndefined();
  });

  it.each([
    ['takes the foreground', ''],
    ['takes a nested shell', 'bash --norc --noprofile -i\r'],
  ])('drops what an agent reported once another job %s', async (_name, setup) => {
    const session = launch(shell);
    session.write(setup);
    session.write(`sh -c 'printf "${report('state=working')}"; sleep 0.4'; sleep 5\r`);
    await until(() => programs()?.length === 1);
    await until(
      async () => (await session.foregroundJob()) === 'sleep' && programs()?.length === 0,
    );
  });

  it('keeps what an agent reports while a child it started has the terminal', async () => {
    const session = launch(shell);
    const blocked = report('state=blocked:kind=permission');
    // Interactive bash takes the terminal in its own process group and gives it back on exit.
    session.write(
      `sh -c 'printf "${report('state=working')}"; sleep 0.3; bash --norc --noprofile -ic "sleep 0.3; printf \\"${blocked}\\"; sleep 1.2"; sleep 30'\r`,
    );
    await until(() => programs()?.[0]?.state === 'blocked');
    const expected = [{ id: '', state: 'blocked', kind: 'permission' }];
    await sleep(1_000);
    expect(programs(), 'while the child has the terminal').toMatchObject(expected);
    await sleep(1_500);
    expect(programs(), 'once the agent has it back').toMatchObject(expected);
  });

  it('drops what an agent reported once an unrelated job reports', async () => {
    const session = launch(shell);
    session.write(
      `sh -c 'printf "${report('state=working:id=a')}"; sleep 0.3'; sh -c 'printf "${report('state=working:id=b')}"; sleep 5'\r`,
    );
    await until(() => programs()?.some((record) => record.id === 'b') === true);
    // Before the next once-a-second foreground check.
    await until(() => programs()?.length === 1, 500);
    expect(programs()).toMatchObject([{ id: 'b', state: 'working' }]);
  });

  it('credits a report to the agent only until its launch shell replaces itself', async () => {
    const session = agentSession(
      `sh -c 'printf "${report('state=done:id=turn:app=claude')}"; sleep 0.5'`,
    );
    expect(session.info.agent).toBe('claude');
    await until(() => programs()?.length === 1);
    expect(programs()).toMatchObject([{ id: 'turn', state: 'done', source: 'agent' }]);

    await until(
      async () => (await session.foregroundJob()) === undefined && programs()?.length === 1,
    );
    session.write(`printf '${report('state=error:id=turn')}${report('state=blocked:id=late')}'\r`);
    await until(() => programs()?.length === 3);
    expect(programs()).toMatchObject([
      { id: 'turn', state: 'done', source: 'agent' },
      { id: 'turn', state: 'error', source: 'unverified' },
      { id: 'late', state: 'blocked', source: 'unverified' },
    ]);

    session.write(`printf '${report('state=clear:id=turn')}'\r`);
    await until(() => programs()?.length === 2);
    expect(programs()?.map((record) => record.id)).toEqual(['turn', 'late']);
    session.write("printf '\\033c'\r");
    await until(() => programs()?.length === 1);
    expect(programs()).toMatchObject([{ id: 'turn', state: 'done', source: 'agent' }]);
  });

  it('stops crediting the agent once its launch shell is gone, even if no report was there to see it', async () => {
    const session = agentSession('true');
    // Past the once-a-second launch check.
    await sleep(1_300);
    // The later shell replaces itself with a command that ends with the launch arguments.
    // `true` after the sleep keeps the shell from replacing itself once more with `sleep`.
    session.write(
      `exec /bin/sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 3; true' x -i -c 'true; exec /bin/sh'\r`,
    );
    await until(() => programs()?.length === 1);
    expect(programs()).toMatchObject([
      { state: 'blocked', kind: 'permission', source: 'unverified' },
    ]);
  });

  it('types text into a running agent, and never into the shell an ended agent leaves', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'disnodo-send-'));
    try {
      const running = agentSession('cat');
      expect(await running.sendToAgent('hello')).toEqual({ sent: true });

      const ended = agentSession('true');
      const ran = join(dir, 'ran');
      expect(await ended.sendToAgent(`touch '${ran}'`)).toEqual({ sent: false, reason: 'ended' });
      const marker = join(dir, 'shell-ran');
      ended.write(`touch '${marker}'\r`);
      await until(() => existsSync(marker));
      expect(existsSync(ran)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('credits the agent when the shell is a wrapper script that starts the real shell', async () => {
    // The kernel runs it as `/bin/sh <script> <args>`, which execs bash with its own flags first.
    launch(
      {
        file: join(process.cwd(), 'e2e/fixtures/test-shell.sh'),
        args: [
          '-i',
          '-c',
          `sh -c 'printf "${report('state=done')}"; sleep 0.5'; exec /bin/sh`,
          'disnodo-agent',
        ],
      },
      { agent: 'claude' },
    );
    await until(() => programs()?.length === 1);
    expect(programs()).toMatchObject([{ state: 'done', source: 'agent' }]);
  });

  it('credits a report in a plain session to no one, with the name of the job that wrote it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'disnodo-forged-'));
    try {
      const session = launch(shell, { cwd: directory });
      expect(session.info.agent).toBeUndefined();
      // `tail -f` keeps one process name while it follows.
      session.write(
        `printf '${report('state=blocked:kind=permission')}' > crafted; tail -f crafted\r`,
      );
      await until(() => programs()?.length === 1);
      expect(programs()).toEqual([
        {
          id: '',
          state: 'blocked',
          kind: 'permission',
          source: 'unverified',
          reporter: 'tail',
          since: expect.any(Number) as number,
        },
      ]);
    } finally {
      await host.shutdown({ graceMs: 200 });
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ['working', 'state=working'],
    ['blocked', 'state=blocked:kind=permission'],
  ] as const)('notices an agent killed while its last report said %s', async (during, body) => {
    const session = agentSession(`sh -c 'printf "${report(body)}"; sleep 0.4; kill -9 $$'`);
    await until(() => programs()?.length === 1);
    expect(host.list()[0]?.endedDuring).toBeUndefined();
    expect(host.list()[0]?.endedAt).toBeUndefined();
    const reportedAt = programs()?.[0]?.since ?? Infinity;
    await until(() => host.list()[0]?.endedDuring !== undefined);
    expect(host.list()[0]?.endedDuring).toBe(during);
    expect(host.list()[0]?.endedAt).toBeGreaterThan(reportedAt);
    expect(programs()).toEqual([]);

    session.write(`printf '${report('state=done')}${report('state=clear')}'; printf '\\033c'\r`);
    await sleep(500);
    expect(host.list()[0]?.endedDuring).toBe(during);
  });

  it('notices an agent session whose terminal process exits in the middle of a turn', async () => {
    launch(
      {
        file: '/bin/sh',
        args: [
          '-i',
          '-c',
          // Not `exec`ed into: the launch process stays until it exits itself.
          `sh -c 'printf "${report('state=working')}"; sleep 0.3'; true`,
          'disnodo-agent',
        ],
      },
      { agent: 'claude' },
    );
    await until(() => host.list()[0]?.status.kind === 'exited');
    expect(host.list()[0]?.endedDuring).toBe('working');
  });

  it('does not notice an agent whose turn ended before its job did', async () => {
    agentSession(`sh -c 'printf "${report('state=working')}${report('state=done')}"; sleep 0.3'`);
    await until(() => programs()?.[0]?.state === 'done');
    await until(() => programs()?.length === 1);
    // Past the once-a-second foreground check.
    await sleep(1_500);
    expect(host.list()[0]?.endedDuring).toBeUndefined();
    expect(programs()).toMatchObject([{ state: 'done', source: 'agent' }]);
  });

  it('ignores a prompt mark printed while the launch process is still alive', async () => {
    agentSession(
      `sh -c 'printf "${report('state=working')}"; sleep 0.3; printf "\\033]133;A\\007"; sleep 1.5'`,
    );
    await until(() => programs()?.length === 1);
    await until(() => programs()?.length === 0);
    await sleep(2_500);
    expect(host.list()[0]?.endedDuring).toBeUndefined();
  });

  it('keeps a blocked record across foreground checks while its job runs', async () => {
    const session = launch(shell);
    session.write(`sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 30'\r`);
    await until(() => programs()?.length === 1);
    await sleep(2_300);
    expect(programs()).toHaveLength(1);
  });

  it('notifies once for a program repeating the same report on every redraw', async () => {
    let changes = 0;
    host.onChange(() => (changes += 1));
    const burst = report('state=working').repeat(50);
    launch(sh(`for i in 1 2 3 4 5; do printf '${burst}'; sleep 0.1; done; sleep 5`));
    await until(() => programs()?.length === 1);
    await sleep(700);
    // One for creating the session, one for the first report.
    expect(changes).toBe(2);
  });

  it('coalesces a burst of changing reports into few notifications', async () => {
    let changes = 0;
    host.onChange(() => (changes += 1));
    const burst = (report('state=working') + report('state=idle')).repeat(200);
    launch(sh(`printf '${burst}'; sleep 5`));
    await until(() => programs()?.[0]?.state === 'idle');
    await sleep(200);
    // A macOS PTY hands the burst over in more reads than Linux does; 400 reports still make a handful.
    expect(changes).toBeLessThanOrEqual(5);
  });
});

describe('kept sessions', () => {
  const folders: string[] = [];
  afterEach(async () => {
    await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
  });

  /** Runs `script` as a file, so the launch process is never replaced. */
  const agentScript = async (script: string) => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-agent-'));
    folders.push(folder);
    const file = join(folder, 'agent.sh');
    await writeFile(file, script);
    // The marker, as agentLaunch adds it, is what macOS's ps comparison recognises.
    return launch({ file: '/bin/sh', args: [file, 'disnodo-agent'] }, { agent: 'qwen' });
  };
  const titles = (count: number) =>
    `for n in ${Array.from({ length: count }, (_, i) => i + 1).join(' ')}; do printf '\\033]0;title '$n'\\007'; sleep 0.06; done`;

  function openStore(): KeptSessions {
    const db = openDatabase(':memory:');
    const catalog = new Catalog(db);
    catalog.addProject({ id: 'p1' as ProjectId, root: '/repo', name: 'repo', createdAt: 1 });
    catalog.insertWorkspace({
      id: workspaceId,
      projectId: 'p1' as ProjectId,
      name: 'one',
      branch: 'one',
      path: '/repo/one',
      baseCommit: 'abc',
      createdAt: 2,
      archivedAt: null,
      setupFingerprint: null,
      named: true,
    });
    return new KeptSessions(db);
  }

  const past: PastSessionInfo = {
    id: 'past-1' as TerminalSessionId,
    workspaceId,
    title: 'Claude Code',
    cwd: '/repo/one',
    size,
    status: { kind: 'past', lastSeen: 'blocked' },
    createdAt: 1,
    agent: 'qwen',
    programs: [{ id: '', state: 'done', message: 'Rebased', source: 'agent', since: 1 }],
  };

  it('lists sessions from before this run first, with no process, and closes them for good', () => {
    const store = openStore();
    store.put(past);
    host = createHost({ keptSessions: store });
    const changes: number[] = [];
    host.onChange(() => changes.push(1));
    const { info: live } = launch(sh('sleep 5'));

    expect(host.list().map(({ id }) => id)).toEqual([past.id, live.id]);
    expect(host.list()[0]).toEqual(past);
    expect(host.get(past.id)).toBeUndefined();

    void host.close(past.id);
    expect(host.list().map(({ id }) => id)).toEqual([live.id]);
    expect(store.all()).toEqual([]);
    expect(changes.length).toBeGreaterThan(1);
    void host.close(past.id);
  });

  it('reopens a session in place, under its id, name and place, and keeps it if it cannot start', async () => {
    const store = openStore();
    const named = { ...past, title: 'Rebase helper', name: 'Rebase helper' };
    store.put(named);
    host = createHost({ keptSessions: store });
    const { info: later } = launch(sh('sleep 5'));
    const again = {
      workspaceId,
      size,
      command: sh('sleep 5'),
      agent: 'claude',
      resumeId: 'conversation-1',
    } as const;

    await expect(host.reopen(past.id, { ...again, cwd: '/definitely/not/here' })).rejects.toThrow(
      /Not a directory/,
    );
    expect(host.list()).toEqual([named, later]);

    const reopened = await host.reopen(past.id, { ...again, cwd: tmpdir() });
    expect(reopened).toMatchObject({
      id: past.id,
      createdAt: past.createdAt,
      name: 'Rebase helper',
      title: 'Rebase helper',
      status: { kind: 'running' },
    });
    expect(host.list().map(({ id }) => id)).toEqual([past.id, later.id]);
    await expect(host.reopen(past.id, { ...again, cwd: tmpdir() })).rejects.toThrow(/running/);
    await host.shutdown({ graceMs: 200 });
    expect(store.all()).toMatchObject([{ id: past.id, name: 'Rebase helper', createdAt: 1 }]);
  });

  it('reopens an exited session in place, ending what its last process left', async () => {
    const tag = String(Math.random()).slice(2, 8);
    const left = () => processesMatching(`^sleep 66\\.${tag}$`);
    const { info } = launch(sh(`nohup sleep 66.${tag} >/dev/null 2>&1 & sleep 0.3; exit 3`));
    await until(() => host.get(info.id)?.info.status.kind === 'exited' && left().length === 1);
    const reopened = await host.reopen(info.id, {
      workspaceId,
      cwd: tmpdir(),
      size,
      command: sh('sleep 5'),
    });
    expect(reopened).toMatchObject({
      id: info.id,
      createdAt: info.createdAt,
      status: { kind: 'running' },
    });
    expect(left()).toEqual([]);
  });

  it('ends a session as quitting does, keeping a conversation to reopen and dropping a bare shell', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    const tag = String(Math.random()).slice(2, 8);
    const left = () => processesMatching(`^sleep 67\\.${tag}$`);
    const agent = launch(sh(`nohup sleep 67.${tag} >/dev/null 2>&1 & sleep 30`), {
      agent: 'claude',
      resumeId: 'conversation-1',
      givenName: 'Login fix',
    }).info;
    const shell = launch(sh('sleep 30')).info;
    await until(() => left().length === 1);

    expect(await Promise.all([host.endKeeping(agent.id), host.endKeeping(shell.id)])).toEqual([
      true,
      true,
    ]);
    expect(left()).toEqual([]);
    const kept = {
      id: agent.id,
      name: 'Login fix',
      createdAt: agent.createdAt,
      resumeId: 'conversation-1',
      status: { kind: 'past' },
    };
    expect(host.list()).toMatchObject([kept]);
    expect(store.all()).toMatchObject([kept]);
  });

  it('takes a reopened agent for itself from its first moment, not for what it was forked from', async () => {
    const store = openStore();
    // Several at once: a check between fork and exec is a matter of timing.
    const ids = Array.from({ length: 8 }, (_, n) => `past-${n}` as TerminalSessionId);
    for (const id of ids) store.put({ ...past, id });
    host = createHost({ keptSessions: store });
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-agent-'));
    folders.push(folder);
    await writeFile(join(folder, 'agent.sh'), 'sleep 5');
    const running = await Promise.all(
      ids.map(async (id) => {
        await host.reopen(id, {
          workspaceId,
          cwd: tmpdir(),
          size,
          command: { file: '/bin/sh', args: [join(folder, 'agent.sh'), 'disnodo-agent'] },
          agent: 'qwen',
        });
        return host.get(id)!.agentRunning();
      }),
    );
    expect(running).toEqual(ids.map(() => true));
  });

  it('starts nothing for a session closed while its last process ended', async () => {
    const { info } = launch(sh('exit 3'));
    await until(() => host.get(info.id)?.info.status.kind === 'exited');
    const reopening = host.reopen(info.id, {
      workspaceId,
      cwd: tmpdir(),
      size,
      command: sh('sleep 5'),
    });
    expect(host.list().map(({ id }) => id)).toEqual([info.id]);
    await host.close(info.id);
    await expect(reopening).rejects.toThrow(/closed/);
    expect(host.list()).toEqual([]);
  });

  it('keeps a session that reported a result, and drops the row when it is closed', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    const { info } = await agentScript(
      `printf '${report('state=done:msg=UmViYXNlZA==')}'; sleep 30`,
    );
    await until(() => store.all().length === 1);
    expect(store.all()[0]).toMatchObject({
      id: info.id,
      status: { kind: 'past' },
      programs: [{ state: 'done', message: 'Rebased', source: 'agent' }],
    });

    void host.close(info.id);
    expect(store.all()).toEqual([]);
  });

  it('drops the row once the agent has moved on and nothing remains', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    await agentScript(
      `printf '${report('state=done')}'; sleep 0.4; printf '${report('state=idle')}'; sleep 30`,
    );
    await until(() => store.all().length === 1);
    await until(() => programs()?.[0]?.state === 'idle');
    await until(() => store.all().length === 0);
  });

  it('keeps an agent that was mid-turn as `lastSeen`, and a later relaunch lists it', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    await agentScript(`printf '${report('state=blocked:kind=question')}'; sleep 30`);
    await until(() => store.all().length === 1);
    expect(store.all()[0]?.status).toEqual({ kind: 'past', lastSeen: 'blocked' });
    await host.shutdown({ graceMs: 200 });

    const relaunched = createHost({ keptSessions: store });
    expect(relaunched.list()).toHaveLength(1);
    expect(relaunched.list()[0]?.status).toEqual({ kind: 'past', lastSeen: 'blocked' });
  });

  it('stores the last title the program set when the host shuts down', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    await agentScript(`printf '${report('state=done')}'; ${titles(12)}; sleep 30`);
    await until(() => host.list().some((session) => session.title === 'title 12'));
    await host.shutdown({ graceMs: 200 });
    expect(store.all()[0]?.title).toBe('title 12');
  });

  it("holds a given name over the program's titles, stores it at once, and returns the program's title when cleared", async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    const { info } = await agentScript(
      `printf '${report('state=done')}'; printf '\\033]0;first\\007'; sleep 0.5; printf '\\033]0;second\\007'; sleep 30`,
    );
    const title = () => host.list()[0]?.title;
    await until(() => title() === 'first');
    await until(() => store.all().length === 1);

    host.rename(info.id, '  API server ');
    expect(title()).toBe('API server');
    expect(store.all()[0]?.title).toBe('API server');

    await sleep(900);
    expect(title()).toBe('API server');
    expect(store.all()[0]?.title).toBe('API server');

    host.rename(info.id, '   ');
    expect(title()).toBe('second');
    host.rename(info.id, `${'a'.repeat(199)}👩‍👩‍👧tail`);
    expect(title()).toBe(`${'a'.repeat(199)}👩‍👩‍👧`);
    host.rename(info.id, 'kept');
    await host.shutdown({ graceMs: 200 });
    expect(createHost({ keptSessions: store }).list()[0]?.title).toBe('kept');
  });

  it('deletes nothing when it shuts down, whatever the sessions do while they end', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    await agentScript(
      `trap 'printf "${report('state=clear')}"; sleep 0.5; exit 0' HUP; printf '${report('state=done:msg=UmViYXNlZA==')}${report('state=working:id=turn')}'; while :; do sleep 0.1; done`,
    );
    await agentScript(`printf '${report('state=blocked:kind=permission')}'; sleep 30`);
    await until(() => store.all().length === 2);
    const before = store.all();

    await host.shutdown({ graceMs: 2_000 });
    expect(store.all()).toEqual(before);
  });

  it('keeps a report that arrived just before the host shut down', async () => {
    const store = openStore();
    host = createHost({ keptSessions: store });
    const { info } = await agentScript(
      `sleep 0.3; printf '${report('state=done:msg=UmViYXNlZA==')}'; sleep 30`,
    );
    await until(() => programs()?.length === 1);
    await host.shutdown({ graceMs: 200 });
    expect(store.all().map(({ id }) => id)).toEqual([info.id]);
  });

  it('keeps going, and says so, when the store cannot write, and writes at the next change', async () => {
    const store = openStore();
    let failures = 1;
    const failingOnce: KeptSessionStore = {
      all: () => store.all(),
      put: (session) => {
        if (failures-- > 0) throw new Error('disk full');
        store.put(session);
      },
      delete: (id) => {
        store.delete(id);
      },
    };
    const errors: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      host = createHost({ keptSessions: failingOnce });
      await agentScript(
        `printf '${report('state=done')}'; sleep 0.5; printf '\\033]0;renamed\\007'; sleep 30`,
      );
      await until(() => errors.length === 1);
      expect(host.list()[0]?.status.kind).toBe('running');
      expect(store.all()).toEqual([]);
      await until(() => store.all().length === 1);
      expect(errors).toHaveLength(1);
    } finally {
      console.error = original;
    }
  });
});

describe('terminalEnvironment', () => {
  it('drops host-only variables and identifies the terminal', () => {
    const env = terminalEnvironment({
      PATH: '/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
      DISNODO_USER_DATA_DIR: '/tmp/x',
      GIT_DIR: '/elsewhere/.git',
      LANG: 'it_IT.UTF-8',
    });
    expect(env).toEqual({
      PATH: '/usr/bin',
      LANG: 'it_IT.UTF-8',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'disnodo',
    });
  });

  it('drops the identity of the terminal Disnodo was started from', () => {
    const env = terminalEnvironment({
      PATH: '/usr/bin',
      TMUX: '/tmp/tmux-1000/default,4242,0',
      TMUX_PANE: '%3',
      TERM: 'tmux-256color',
      TERM_PROGRAM: 'tmux',
      TERM_PROGRAM_VERSION: '3.5a',
      KITTY_WINDOW_ID: '1',
      KITTY_LISTEN_ON: 'unix:/tmp/kitty',
      KITTY_CONFIG_DIRECTORY: '/home/dev/kitty',
      TMUXINATOR_CONFIG: '/home/dev/tmuxinator',
    });
    expect(env).toEqual({
      PATH: '/usr/bin',
      KITTY_CONFIG_DIRECTORY: '/home/dev/kitty',
      TMUXINATOR_CONFIG: '/home/dev/tmuxinator',
      LANG: 'en_US.UTF-8',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'disnodo',
    });
  });
});
