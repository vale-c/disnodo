import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Terminal as HeadlessTerminal } from '@xterm/headless';
import { afterEach, describe, expect, it } from 'vitest';
import { flowHighWatermark, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import { enableUnicode11 } from '@shared/unicode-widths';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { isAlive } from '../environment/fixture';
import { openDatabase } from '../storage/database';
import { Catalog } from '../workspace/catalog';
import { KeptSessions, type KeptSessionStore, type PastSessionInfo } from './kept-sessions';
import { TerminalHost, terminalEnvironment } from './terminal-host';
import type { HostedSession, TerminalSink } from './terminal-session';
import { pasteText } from './terminal-session';

const aTimestamp = expect.any(Number) as number;

const workspaceId = 'test-workspace' as WorkspaceId;

const hosts: TerminalHost[] = [];

function createHost(options: { readonly keptSessions?: KeptSessionStore } = {}): TerminalHost {
  const host = new TerminalHost({
    baseEnv: { ...process.env, PS1: '$ ' },
    platform: 'linux',
    ...options,
  });
  hosts.push(host);
  return host;
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.shutdown({ graceMs: 200 })));
});

/** A sink that records everything it receives, optionally acknowledging as it goes. */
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
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const sh = (script: string) => ({ file: '/bin/sh', args: ['-c', script] });

describe('TerminalHost', () => {
  it('streams output and reports the exit status', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('echo hello-$((6*7)); exit 3'),
    });
    const sink = new Recorder();
    host.get(info.id)?.attach(sink);
    await until(() => sink.exitStatus !== undefined);
    expect(sink.snapshot).toBeDefined();
    expect(sink.snapshot! + sink.output).toContain('hello-42');
    expect(sink.exitStatus).toEqual({ exitCode: 3, signal: null });
    expect(host.list()[0]?.status).toEqual({ kind: 'exited', exitCode: 3, signal: null });
  });

  it('makes resizes visible to the process', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('sh'),
    });
    const session = host.get(info.id)!;
    const sink = new Recorder();
    session.attach(sink);

    session.write('stty size\r');
    await until(() => sink.output.includes('24 80'));
    session.resize({ cols: 132, rows: 41 });
    session.write('stty size\r');
    await until(() => sink.output.includes('41 132'));
    expect(host.list()[0]?.size).toEqual({ cols: 132, rows: 41 });
  });

  it('keeps pasted text inside the paste, whatever it holds', async () => {
    const host = createHost();
    // Nested, the end marker survives a single removal: ESC [ 2 0 ESC [ 2 0 1 ~ 1 ~.
    const hostile = 'a\x1b[20\x1b[201~1~b\r\x15c\x03\nd';
    const delivered = '\x1b[200~' + pasteText(hostile) + '\x1b[201~';
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh(
        `stty raw -echo; printf '\\033[?2004h'; head -c ${Buffer.byteLength(delivered)} | od -An -tx1`,
      ),
    });
    const session = host.get(info.id)!;
    const sink = new Recorder();
    session.attach(sink);
    await new Promise((resolve) => setTimeout(resolve, 300));
    session.paste(hostile, false);
    await until(() => sink.exitStatus !== undefined);
    const bytes = ((sink.snapshot ?? '') + sink.output).replace(/\s+/g, ' ');
    expect(bytes).toContain(Buffer.from(delivered).toString('hex').replace(/(..)/g, '$1 ').trim());
    // ESC only opens and closes the paste; no carriage return or other control key gets through.
    expect(pasteText(hostile)).toBe('a[20[201~1~b\nc\nd');
  });

  it('passes binary input through byte for byte', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('stty raw -echo; head -c 3 | od -An -tx1'),
    });
    const session = host.get(info.id)!;
    const sink = new Recorder();
    session.attach(sink);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // A legacy mouse report byte above 0x7f; as text it would be sent as UTF-8 (c2 85).
    session.write(Buffer.from([0x41, 0x85, 0x42]));
    await until(() => sink.exitStatus !== undefined);
    // od spaces its columns differently on Linux and macOS.
    expect(((sink.snapshot ?? '') + sink.output).replace(/\s+/g, ' ')).toContain('41 85 42');
  });

  it('replays the screen to a new attachment and stops feeding a detached one', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('sh'),
    });
    const session = host.get(info.id)!;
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
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 40, rows: 10 },
      // One write per line keeps output flowing while the second consumer attaches.
      command: sh('seq 1 3000 | while read n; do echo "$n"; done; sleep 5'),
    });
    const session = host.get(info.id)!;
    const early = new Recorder();
    early.autoAck = session.attach(early).ack;
    await until(() => early.output.includes('\n100\r'));

    const late = new Recorder();
    late.autoAck = session.attach(late).ack;
    await until(() => early.output.includes('\n3000\r'));
    await until(() => (late.snapshot ?? '').includes('3000') || late.output.includes('3000'));

    const replay = new HeadlessTerminal({
      cols: 40,
      rows: 10,
      scrollback: 5_000,
      allowProposedApi: true,
    });
    await new Promise<void>((resolve) => {
      replay.write((late.snapshot ?? '') + late.output, resolve);
    });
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
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('yes'),
    });
    const session = host.get(info.id)!;
    const slow = new Recorder();
    const attachment = session.attach(slow);

    await until(() => slow.output.length > flowHighWatermark);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const plateau = slow.output.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Paused: nothing more arrives, and what arrived stays near the watermark.
    expect(slow.output.length).toBe(plateau);
    expect(plateau).toBeLessThan(flowHighWatermark + 256 * 1024);

    attachment.ack(slow.output.length);
    await until(() => slow.output.length > plateau + flowHighWatermark / 2);
  });

  it('closing a session hangs up its process', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: sh('sleep 60'),
    });
    if (info.status.kind !== 'running') throw new Error('expected a running session');
    const pid = info.status.pid;
    void host.close(info.id);
    expect(host.list()).toEqual([]);
    await until(() => !isAlive(pid));
  });

  it('shuts down only once every process has exited, killing those that ignore the hangup', async () => {
    const host = createHost();
    const pids: number[] = [];
    for (const command of [sh('sleep 60'), sh("trap '' HUP; exec sleep 60")]) {
      const info = await host.create({
        workspaceId,
        cwd: tmpdir(),
        size: { cols: 80, rows: 24 },
        command,
      });
      if (info.status.kind !== 'running') throw new Error('expected a running session');
      pids.push(info.status.pid);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    await host.shutdown({ graceMs: 300 });
    expect(host.list()).toEqual([]);
    expect(pids.map(isAlive)).toEqual([false, false]);
  });

  it('names the foreground job only while one runs in the shell', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    await until(async () => (await session.foregroundJob()) === undefined);
    expect(await host.runningJobs()).toEqual([]);
    session.write('sleep 30\r');
    await until(async () => (await session.foregroundJob()) === 'sleep');
    expect(await host.runningJobs()).toEqual(['sleep']);
    session.write('\x03');
    await until(async () => (await session.foregroundJob()) === undefined);
  });

  it('treats a shell started through a wrapper as idle', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 80, rows: 24 },
      // env execs sh in place, so the process is named "sh", not "env".
      command: { file: '/usr/bin/env', args: ['sh', '-i'] },
    });
    const session = host.get(info.id)!;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await session.foregroundJob()).toBeUndefined();
  });

  it('rejects a working directory that does not exist', async () => {
    const host = createHost();
    await expect(
      host.create({
        workspaceId,
        cwd: '/definitely/not/here',
        size: { cols: 80, rows: 24 },
      }),
    ).rejects.toThrow(/Not a directory/);
  });
});

describe('reattaching', () => {
  it('restores the screen and the modes a full-screen program set', async () => {
    const host = createHost();
    const program = [
      // Alternate screen, truecolor text, wide characters.
      '\\033[?1049h\\033[H\\033[38;2;255;100;0mtruecolor\\033[0m 漢字🙂',
      // Application cursor keys, bracketed paste, SGR mouse reporting, focus events.
      '\\033[?1h\\033[?2004h\\033[?1000h\\033[?1006h\\033[?1004h',
      // Hidden cursor and a steady bar cursor.
      '\\033[?25l\\033[6 q',
    ].join('');
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 40, rows: 10 },
      command: sh(`printf '${program}'; echo; echo ready; sleep 30`),
    });
    const session = host.get(info.id)!;
    const first = new Recorder();
    session.attach(first);
    await until(() => first.output.includes('ready'));

    const late = new Recorder();
    session.attach(late);
    await until(() => late.snapshot !== undefined);
    const replay = new HeadlessTerminal({ cols: 40, rows: 10, allowProposedApi: true });
    await new Promise<void>((resolve) => {
      replay.write(late.snapshot!, resolve);
    });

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

  it('places text after an emoji where the program that printed it expects', async () => {
    const host = createHost();
    // Full-screen programs position text by column and count an emoji as two cells.
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 40, rows: 10 },
      command: sh(`printf '\\033[2J\\033[H😀\\033[1;3HX\\033[3;1H'; echo ready; sleep 30`),
    });
    const session = host.get(info.id)!;
    const first = new Recorder();
    session.attach(first);
    await until(() => first.output.includes('ready'));

    const late = new Recorder();
    session.attach(late);
    await until(() => late.snapshot !== undefined);
    const replay = new HeadlessTerminal({ cols: 40, rows: 10, allowProposedApi: true });
    enableUnicode11(replay);
    await new Promise<void>((resolve) => {
      replay.write(late.snapshot!, resolve);
    });

    const line = replay.buffer.active.getLine(0)!;
    expect(line.translateToString(true)).toBe('😀X');
    expect(line.getCell(2)!.getChars()).toBe('X');
    replay.dispose();
  });

  it('forgets modes the program turned off', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size: { cols: 40, rows: 10 },
      command: sh(
        `printf '\\033[?1006h\\033[?25l\\033[6 q\\033[?1006l\\033[?25h\\033[0 q'; echo ready; sleep 30`,
      ),
    });
    const session = host.get(info.id)!;
    const first = new Recorder();
    session.attach(first);
    await until(() => first.output.includes('ready'));
    const late = new Recorder();
    session.attach(late);
    await until(() => late.snapshot !== undefined);
    for (const restored of ['\x1b[?1006h', '\x1b[?25l', '\x1b[6 q']) {
      expect(late.snapshot).not.toContain(restored);
    }
  });
});

describe('program status', () => {
  const size = { cols: 80, rows: 24 };
  /** OSC 7501 for sh's printf; \134 is the backslash that ends the sequence. */
  const report = (body: string) => `\\033]7501;${body}\\033\\134`;
  const fixture = {
    file: process.execPath,
    args: [join(process.cwd(), 'e2e/fixtures/status-agent.mjs')],
  };

  /** Answers device-attributes queries a moment after seeing them, as the renderer's terminal does. */
  class RendererLike extends Recorder {
    readonly #session: HostedSession;

    constructor(session: HostedSession) {
      super();
      this.#session = session;
    }

    override data(chunk: string): void {
      super.data(chunk);
      const queries = chunk.split('\x1b[c').length - 1;
      for (let index = 0; index < queries; index += 1) {
        setTimeout(() => {
          this.#session.write('\x1b[?1;2c');
        }, 5);
      }
    }
  }

  it('answers a support query before the renderer answers the query sent after it', async () => {
    const host = createHost();
    const session = host.get(
      (await host.create({ workspaceId, cwd: tmpdir(), size, command: fixture })).id,
    )!;
    const renderer = new RendererLike(session);
    session.attach(renderer);
    await until(() => /status protocol \w+/.test(renderer.output));
    expect(renderer.output).toContain('status protocol supported');
  });

  it('keeps what a program reports and drops its unfinished records when it exits', async () => {
    const host = createHost();
    const before = Date.now();
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: sh(
        `printf '${report('state=working:app=agent')}${report('state=done:id=build')}'; sleep 0.5`,
      ),
    });
    await until(() => host.list()[0]?.programs.length === 2);
    expect(host.list()[0]?.programs).toMatchObject([
      { id: '', state: 'working', app: 'agent' },
      { id: 'build', state: 'done' },
    ]);
    for (const record of host.list()[0]?.programs ?? []) {
      expect(record.since).toBeGreaterThanOrEqual(before);
      expect(record.since).toBeLessThanOrEqual(Date.now());
    }
    await until(() => host.list()[0]?.status.kind === 'exited');
    expect(host.list()[0]?.programs).toMatchObject([{ id: 'build', state: 'done' }]);
  });

  it('drops what a killed agent reported once the shell has the foreground again', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    session.write(
      `sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 0.4; kill -9 $$'\r`,
    );
    await until(() => host.list()[0]?.programs.length === 1);
    expect(host.list()[0]?.programs).toMatchObject([
      { id: '', state: 'blocked', kind: 'permission' },
    ]);
    await until(() => host.list()[0]?.programs.length === 0);
    expect(host.list()[0]?.status.kind).toBe('running');
    expect(host.list()[0]?.endedDuring).toBeUndefined();
  });

  it('drops what an agent reported once another job takes the foreground', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    session.write(`sh -c 'printf "${report('state=working')}"; sleep 0.4'; sleep 5\r`);
    await until(() => host.list()[0]?.programs.length === 1);
    await until(
      async () =>
        (await session.foregroundJob()) === 'sleep' && host.list()[0]?.programs.length === 0,
    );
  });

  it('keeps what an agent reports while a child it started has the terminal', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    const blocked = report('state=blocked:kind=permission');
    // The interactive bash takes the terminal in a process group of its own,
    // reports from there, and gives the terminal back when it exits.
    session.write(
      `sh -c 'printf "${report('state=working')}"; sleep 0.3; bash --norc --noprofile -ic "sleep 0.3; printf \\"${blocked}\\"; sleep 1.2"; sleep 30'\r`,
    );
    await until(() => host.list()[0]?.programs[0]?.state === 'blocked');
    const expected = [{ id: '', state: 'blocked', kind: 'permission' }];
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(host.list()[0]?.programs, 'while the child has the terminal').toMatchObject(expected);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(host.list()[0]?.programs, 'once the agent has it back').toMatchObject(expected);
  });

  it('drops what an agent reported once another job takes a nested shell', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    session.write('bash --norc --noprofile -i\r');
    session.write(`sh -c 'printf "${report('state=working')}"; sleep 0.4'; sleep 5\r`);
    await until(() => host.list()[0]?.programs.length === 1);
    await until(
      async () =>
        (await session.foregroundJob()) === 'sleep' && host.list()[0]?.programs.length === 0,
    );
  });

  it('drops what an agent reported once an unrelated job reports', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    const session = host.get(info.id)!;
    session.write(
      `sh -c 'printf "${report('state=working:id=a')}"; sleep 0.3'; sh -c 'printf "${report('state=working:id=b')}"; sleep 5'\r`,
    );
    await until(() => host.list()[0]?.programs.some((record) => record.id === 'b') === true);
    // Before the next foreground check, which runs once a second.
    await until(() => host.list()[0]?.programs.length === 1, 500);
    expect(host.list()[0]?.programs).toMatchObject([{ id: 'b', state: 'working' }]);
  });

  const agentSession = (host: TerminalHost, script: string) =>
    host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: ['-i', '-c', `${script}; exec /bin/sh`, 'disnodo-agent'] },
      agent: 'claude',
    });

  it('credits a report to the agent only until its launch shell replaces itself', async () => {
    const host = createHost();
    const info = await agentSession(
      host,
      `sh -c 'printf "${report('state=done:id=turn:app=claude')}"; sleep 0.5'`,
    );
    const session = host.get(info.id)!;
    expect(info.agent).toBe('claude');
    await until(() => host.list()[0]?.programs.length === 1);
    expect(host.list()[0]?.programs).toMatchObject([
      { id: 'turn', state: 'done', source: 'agent' },
    ]);

    await until(
      async () =>
        (await session.foregroundJob()) === undefined && host.list()[0]?.programs.length === 1,
    );
    session.write(`printf '${report('state=error:id=turn')}${report('state=blocked:id=late')}'\r`);
    await until(() => host.list()[0]?.programs.length === 3);
    expect(host.list()[0]?.programs).toMatchObject([
      { id: 'turn', state: 'done', source: 'agent' },
      { id: 'turn', state: 'error', source: 'unverified' },
      { id: 'late', state: 'blocked', source: 'unverified' },
    ]);

    session.write(`printf '${report('state=clear:id=turn')}'\r`);
    await until(() => host.list()[0]?.programs.length === 2);
    expect(host.list()[0]?.programs.map((record) => record.id)).toEqual(['turn', 'late']);
    session.write("printf '\\033c'\r");
    await until(() => host.list()[0]?.programs.length === 1);
    expect(host.list()[0]?.programs).toMatchObject([
      { id: 'turn', state: 'done', source: 'agent' },
    ]);
  });

  it('stops crediting the agent once its launch shell is gone, even if no report was there to see it', async () => {
    const host = createHost();
    // The agent exits at once and reports nothing.
    const info = await agentSession(host, 'true');
    const session = host.get(info.id)!;
    // Past the launch check, which runs once a second.
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    // The later shell replaces itself with a command that ends with the launch arguments.
    // `true` after the sleep keeps the shell from replacing itself once more with `sleep`.
    session.write(
      `exec /bin/sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 3; true' x -i -c 'true; exec /bin/sh'\r`,
    );
    await until(() => host.list()[0]?.programs.length === 1);
    expect(host.list()[0]?.programs).toMatchObject([
      { state: 'blocked', kind: 'permission', source: 'unverified' },
    ]);
  });

  it('types text into a running agent, and never into the shell an ended agent leaves', async () => {
    const host = createHost();
    const dir = await mkdtemp(join(tmpdir(), 'disnodo-send-'));
    try {
      const running = host.get((await agentSession(host, 'cat')).id)!;
      expect(await running.sendToAgent('hello')).toEqual({ sent: true });

      // The agent exits at once; its terminal is now a shell that would run the text.
      const ended = host.get((await agentSession(host, 'true')).id)!;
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
    const host = createHost();
    // The kernel runs the script as `/bin/sh <script> <arguments>`, and the script
    // replaces itself with bash, its own flags in front of the arguments it was given.
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: {
        file: join(process.cwd(), 'e2e/fixtures/test-shell.sh'),
        args: [
          '-i',
          '-c',
          `sh -c 'printf "${report('state=done')}"; sleep 0.5'; exec /bin/sh`,
          'disnodo-agent',
        ],
      },
      agent: 'claude',
    });
    await until(() => host.list()[0]?.programs.length === 1);
    expect(host.list()[0]?.programs).toMatchObject([{ state: 'done', source: 'agent' }]);
  });

  it('credits a report in a plain session to no one, with the name of the job that wrote it', async () => {
    const host = createHost();
    const directory = await mkdtemp(join(tmpdir(), 'disnodo-forged-'));
    try {
      const info = await host.create({
        workspaceId,
        cwd: directory,
        size,
        command: { file: '/bin/sh', args: [] },
      });
      expect(info.agent).toBeUndefined();
      // `tail -f` keeps one process name while it follows.
      host
        .get(info.id)!
        .write(`printf '${report('state=blocked:kind=permission')}' > crafted; tail -f crafted\r`);
      await until(() => host.list()[0]?.programs.length === 1);
      expect(host.list()[0]?.programs).toEqual([
        {
          id: '',
          state: 'blocked',
          kind: 'permission',
          source: 'unverified',
          reporter: 'tail',
          since: aTimestamp,
        },
      ]);
    } finally {
      await host.shutdown({ graceMs: 200 });
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ['working', 'state=working', 'working'],
    ['blocked', 'state=blocked:kind=permission', 'blocked'],
  ] as const)(
    'notices an agent killed while its last report said %s',
    async (_name, body, during) => {
      const host = createHost();
      const info = await agentSession(
        host,
        `sh -c 'printf "${report(body)}"; sleep 0.4; kill -9 $$'`,
      );
      const session = host.get(info.id)!;
      await until(() => host.list()[0]?.programs.length === 1);
      expect(host.list()[0]?.endedDuring).toBeUndefined();
      expect(host.list()[0]?.endedAt).toBeUndefined();
      const reportedAt = host.list()[0]?.programs[0]?.since ?? Infinity;
      await until(() => host.list()[0]?.endedDuring !== undefined);
      expect(host.list()[0]?.endedDuring).toBe(during);
      expect(host.list()[0]?.endedAt).toBeGreaterThan(reportedAt);
      expect(host.list()[0]?.programs).toEqual([]);

      session.write(`printf '${report('state=done')}${report('state=clear')}'; printf '\\033c'\r`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(host.list()[0]?.endedDuring).toBe(during);
    },
  );

  it('notices an agent session whose terminal process exits in the middle of a turn', async () => {
    const host = createHost();
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      // Not `exec`ed into: the launch process stays until it exits itself.
      command: {
        file: '/bin/sh',
        args: [
          '-i',
          '-c',
          `sh -c 'printf "${report('state=working')}"; sleep 0.3'; true`,
          'disnodo-agent',
        ],
      },
      agent: 'claude',
    });
    await until(() => host.list()[0]?.status.kind === 'exited');
    expect(host.list()[0]?.endedDuring).toBe('working');
  });

  it('does not notice an agent whose turn ended before its job did', async () => {
    const host = createHost();
    await agentSession(
      host,
      `sh -c 'printf "${report('state=working')}${report('state=done')}"; sleep 0.3'`,
    );
    await until(() => host.list()[0]?.programs[0]?.state === 'done');
    await until(() => host.list()[0]?.programs.length === 1);
    // Past the foreground check, which runs once a second.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(host.list()[0]?.endedDuring).toBeUndefined();
    expect(host.list()[0]?.programs).toMatchObject([{ state: 'done', source: 'agent' }]);
  });

  it('ignores a prompt mark printed while the launch process is still alive', async () => {
    const host = createHost();
    await agentSession(
      host,
      `sh -c 'printf "${report('state=working')}"; sleep 0.3; printf "\\033]133;A\\007"; sleep 1.5'`,
    );
    await until(() => host.list()[0]?.programs.length === 1);
    await until(() => host.list()[0]?.programs.length === 0);
    // Outlasts the 1.5 s sleep.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(host.list()[0]?.endedDuring).toBeUndefined();
  });

  it('keeps a blocked record across foreground checks while its job runs', async () => {
    const host = createHost();
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: { file: '/bin/sh', args: [] },
    });
    // The job reports, so the foreground check runs.
    host
      .get(info.id)!
      .write(`sh -c 'printf "${report('state=blocked:kind=permission')}"; sleep 30'\r`);
    await until(() => host.list()[0]?.programs.length === 1);
    // Past two foreground checks, which run once a second.
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    expect(host.list()[0]?.programs).toHaveLength(1);
  });

  it('notifies once for a program repeating the same report on every redraw', async () => {
    const host = createHost();
    let changes = 0;
    host.onChange(() => (changes += 1));
    const burst = report('state=working').repeat(50);
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: sh(`for i in 1 2 3 4 5; do printf '${burst}'; sleep 0.1; done; sleep 5`),
    });
    await until(() => host.list()[0]?.programs.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 700));
    // One for creating the session, one for the first report.
    expect(changes).toBe(2);
  });

  it('coalesces a burst of changing reports into few notifications', async () => {
    const host = createHost();
    let changes = 0;
    host.onChange(() => (changes += 1));
    const burst = (report('state=working') + report('state=idle')).repeat(200);
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      command: sh(`printf '${burst}'; sleep 5`),
    });
    await until(() => host.list()[0]?.programs[0]?.state === 'idle');
    await new Promise((resolve) => setTimeout(resolve, 200));
    // A macOS PTY hands the burst over in more reads than Linux does; 400 reports still make a handful.
    expect(changes).toBeLessThanOrEqual(5);
  });
});

describe('kept sessions', () => {
  const size = { cols: 80, rows: 24 };
  const report = (body: string) => `\\033]7501;${body}\\033\\134`;
  const folders: string[] = [];
  afterEach(async () => {
    await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
  });
  /**
   * An agent that runs `script` as a file, so its launch process is never
   * replaced and everything it writes counts as the agent's.
   */
  const agentScript = async (script: string) => {
    const folder = await mkdtemp(join(tmpdir(), 'disnodo-agent-'));
    folders.push(folder);
    const file = join(folder, 'agent.sh');
    await writeFile(file, script);
    // The marker, as agentLaunch adds it, is what macOS's ps comparison recognises.
    return {
      command: { file: '/bin/sh', args: [file, 'disnodo-agent'] },
      agent: 'gemini' as const,
    };
  };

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
    agent: 'gemini',
    programs: [{ id: '', state: 'done', message: 'Rebased', source: 'agent', since: 1 }],
  };

  /** A store that counts what the host asks of it. */
  class CountingStore implements KeptSessionStore {
    puts = 0;
    deletes = 0;
    readonly #inner: KeptSessionStore;
    constructor(inner: KeptSessionStore) {
      this.#inner = inner;
    }
    all = () => this.#inner.all();
    put(session: PastSessionInfo): void {
      this.puts += 1;
      this.#inner.put(session);
    }
    delete(id: TerminalSessionId): void {
      this.deletes += 1;
      this.#inner.delete(id);
    }
  }

  it('lists sessions from before this run first, with no process, and closes them for good', async () => {
    const store = openStore();
    store.put(past);
    const host = createHost({ keptSessions: store });
    const changes: number[] = [];
    host.onChange(() => changes.push(1));
    const live = await host.create({ workspaceId, cwd: tmpdir(), size, command: sh('sleep 5') });

    expect(host.list().map(({ id }) => id)).toEqual([past.id, live.id]);
    expect(host.list()[0]).toEqual(past);
    expect(host.get(past.id)).toBeUndefined();

    void host.close(past.id);
    expect(host.list().map(({ id }) => id)).toEqual([live.id]);
    expect(store.all()).toEqual([]);
    expect(changes.length).toBeGreaterThan(1);
    void host.close(past.id);
  });

  it('keeps a session that reported a result, and drops the row when it is closed', async () => {
    const store = openStore();
    const host = createHost({ keptSessions: store });
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(`printf '${report('state=done:msg=UmViYXNlZA==')}'; sleep 30`)),
    });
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
    const counting = new CountingStore(openStore());
    const host = createHost({ keptSessions: counting });
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `printf '${report('state=done')}'; sleep 0.4; printf '${report('state=idle')}'; sleep 30`,
      )),
    });
    await until(() => counting.all().length === 1);
    await until(() => host.list()[0]?.programs[0]?.state === 'idle');
    await until(() => counting.all().length === 0);
    expect(counting.deletes).toBe(1);
  });

  it('keeps an agent that was mid-turn as `lastSeen`, and a later relaunch lists it', async () => {
    const store = openStore();
    const host = createHost({ keptSessions: store });
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(`printf '${report('state=blocked:kind=question')}'; sleep 30`)),
    });
    await until(() => store.all().length === 1);
    expect(store.all()[0]?.status).toEqual({ kind: 'past', lastSeen: 'blocked' });
    await host.shutdown({ graceMs: 200 });

    const relaunched = createHost({ keptSessions: store });
    expect(relaunched.list()).toHaveLength(1);
    expect(relaunched.list()[0]?.status).toEqual({ kind: 'past', lastSeen: 'blocked' });
  });

  it('writes nothing for a plain session, an idle agent, or a title that changes', async () => {
    const counting = new CountingStore(openStore());
    const host = createHost({ keptSessions: counting });
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `printf '${report('state=idle')}'; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do printf '\\033]0;title '$n'\\007'; sleep 0.06; done; sleep 30`,
      )),
    });
    await host.create({ workspaceId, cwd: tmpdir(), size, command: sh('sleep 30') });
    await until(() => host.list().some((session) => session.title === 'title 12'));
    expect(counting.puts).toBe(0);
    expect(counting.deletes).toBe(0);
  });

  it('writes once for a record, not for the title changes after it, and stores the last title at shutdown', async () => {
    const counting = new CountingStore(openStore());
    const host = createHost({ keptSessions: counting });
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `printf '${report('state=done')}'; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do printf '\\033]0;title '$n'\\007'; sleep 0.06; done; sleep 30`,
      )),
    });
    await until(() => host.list().some((session) => session.title === 'title 12'));
    expect(counting.puts).toBe(1);

    await host.shutdown({ graceMs: 200 });
    expect(counting.puts).toBe(2);
    expect(counting.all()[0]?.title).toBe('title 12');
  });

  it("holds a given name over the program's titles, stores it at once, and returns the program's title when cleared", async () => {
    const counting = new CountingStore(openStore());
    const host = createHost({ keptSessions: counting });
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `printf '${report('state=done')}'; printf '\\033]0;first\\007'; sleep 0.5; printf '\\033]0;second\\007'; sleep 30`,
      )),
    });
    const title = () => host.list()[0]?.title;
    await until(() => title() === 'first');
    await until(() => counting.puts === 1);

    host.rename(info.id, '  API server ');
    expect(title()).toBe('API server');
    // Stored without waiting for a record to change or for a clean quit.
    expect(counting.puts).toBe(2);
    expect(counting.all()[0]?.title).toBe('API server');

    // The program's next title arrives and changes nothing the user reads.
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(title()).toBe('API server');
    expect(counting.all()[0]?.title).toBe('API server');

    host.rename(info.id, '   ');
    expect(title()).toBe('second');
    // A name longer than a row can use is cut between characters, never inside one.
    host.rename(info.id, `${'a'.repeat(199)}👩‍👩‍👧tail`);
    expect(title()).toBe(`${'a'.repeat(199)}👩‍👩‍👧`);
    host.rename(info.id, 'kept');
    await host.shutdown({ graceMs: 200 });
    expect(createHost({ keptSessions: counting }).list()[0]?.title).toBe('kept');
  });

  it('deletes nothing when it shuts down, whatever the sessions do while they end', async () => {
    const store = openStore();
    const host = createHost({ keptSessions: store });
    // On hangup it clears every record and lingers, as an agent that tidies up would.
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `trap 'printf "${report('state=clear')}"; sleep 0.5; exit 0' HUP; printf '${report('state=done:msg=UmViYXNlZA==')}${report('state=working:id=turn')}'; while :; do sleep 0.1; done`,
      )),
    });
    await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(`printf '${report('state=blocked:kind=permission')}'; sleep 30`)),
    });
    await until(() => store.all().length === 2);
    const before = store.all();

    await host.shutdown({ graceMs: 2_000 });
    expect(store.all()).toEqual(before);
  });

  it('keeps a report that arrived just before the host shut down', async () => {
    const store = openStore();
    const host = createHost({ keptSessions: store });
    const info = await host.create({
      workspaceId,
      cwd: tmpdir(),
      size,
      ...(await agentScript(
        `sleep 0.3; printf '${report('state=done:msg=UmViYXNlZA==')}'; sleep 30`,
      )),
    });
    await until(() => host.list()[0]?.programs.length === 1);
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
      const host = createHost({ keptSessions: failingOnce });
      await host.create({
        workspaceId,
        cwd: tmpdir(),
        size,
        ...(await agentScript(
          `printf '${report('state=done')}'; sleep 0.5; printf '\\033]0;renamed\\007'; sleep 30`,
        )),
      });
      await until(() => errors.length === 1);
      expect(host.list()[0]?.status.kind).toBe('running');
      expect(store.all()).toEqual([]);
      // Nothing about the record changed, but it was never stored, so the next change stores it.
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
      // The developer's own settings for those programs stay.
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
