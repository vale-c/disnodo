import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A session bus of its own, with no services it can start, and a GNOME Keyring on it when asked.
 * The keyring keeps its files in a folder of its own and has no display to prompt on: it never
 * touches the developer's keyrings.
 */
export interface IsolatedBus {
  /** For DBUS_SESSION_BUS_ADDRESS. */
  readonly address: string;
  startKeyring(): Promise<void>;
  stopKeyring(): Promise<void>;
  close(): Promise<void>;
}

export function canIsolateKeyring(): boolean {
  try {
    execFileSync('sh', ['-c', 'command -v dbus-daemon && command -v gnome-keyring-daemon'], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

export async function isolatedBus(): Promise<IsolatedBus> {
  const dir = await mkdtemp(join(tmpdir(), 'disnodo-bus-'));
  const run = join(dir, 'run');
  await mkdir(run, { mode: 0o700 });
  const config = join(dir, 'bus.conf');
  await writeFile(
    config,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=${run}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`,
  );
  const bus = spawn('dbus-daemon', [`--config-file=${config}`, '--print-address=1', '--nofork'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const address = await new Promise<string>((resolve, reject) => {
    let out = '';
    bus.stdout.setEncoding('utf8');
    bus.stdout.on('data', (chunk: string) => {
      out += chunk;
      if (out.includes('\n')) resolve(out.split('\n')[0]!);
    });
    bus.once('exit', () => {
      reject(new Error('The test bus did not start'));
    });
  });
  const owned = () => {
    try {
      return execFileSync(
        'dbus-send',
        [
          '--session',
          '--print-reply=literal',
          '--dest=org.freedesktop.DBus',
          '/org/freedesktop/DBus',
          'org.freedesktop.DBus.NameHasOwner',
          'string:org.freedesktop.secrets',
        ],
        { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: address }, encoding: 'utf8' },
      ).includes('boolean true');
    } catch {
      return false;
    }
  };
  let keyring: ChildProcess | undefined;
  const stopKeyring = async () => {
    if (keyring?.exitCode !== null) return;
    const exited = once(keyring, 'exit');
    keyring.kill();
    await exited;
    keyring = undefined;
  };
  return {
    address,
    startKeyring: async () => {
      keyring = spawn(
        'gnome-keyring-daemon',
        ['--foreground', '--components=secrets', '--unlock', `--control-directory=${run}/keyring`],
        {
          // Its own home and data: never the developer's keyrings, and no display to prompt on.
          env: {
            PATH: process.env['PATH'] ?? '/usr/bin:/bin',
            HOME: dir,
            XDG_DATA_HOME: join(dir, 'data'),
            XDG_RUNTIME_DIR: run,
            DBUS_SESSION_BUS_ADDRESS: address,
          },
          stdio: ['pipe', 'ignore', 'ignore'],
        },
      );
      keyring.stdin!.end('test-password');
      const deadline = Date.now() + 10_000;
      while (!owned()) {
        if (Date.now() > deadline) throw new Error('The test keyring did not start');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },
    stopKeyring,
    close: async () => {
      await stopKeyring();
      bus.kill();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
