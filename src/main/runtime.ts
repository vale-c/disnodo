/**
 * The persistent session runtime's entry point. The app starts it detached, as its own
 * executable in Node mode, and hands it the shared key on stdin. It must not import Electron.
 */
import { closeInherited, type Descriptor } from '../core/runtime/descriptors';
import { runtimePaths } from '../core/runtime/endpoint';
import { keyLength } from '../core/runtime/protocol';
import { RuntimeServer } from '../core/runtime/runtime-server';

const log = (...args: unknown[]) => {
  console.log(new Date().toISOString(), `[runtime ${process.pid}]`, ...args);
};

/** The first line on stdin: the key, as hex. Nothing else ever arrives there. */
function readKey(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => {
      reject(new Error('no key on stdin'));
    }, 10_000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => {
      text += chunk;
      const end = text.indexOf('\n');
      if (end === -1) return;
      clearTimeout(timer);
      process.stdin.destroy();
      const key = Buffer.from(text.slice(0, end), 'hex');
      if (key.length === keyLength) resolve(key);
      else reject(new Error('malformed key on stdin'));
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      reject(new Error('stdin closed before the key arrived'));
    });
  });
}

/**
 * What the app listed as handed down to this process by accident: Chromium's caches and pipes,
 * which a runtime holding them open kept the next run of the app from starting.
 */
function closeWhatTheAppLeft(): void {
  const listed = process.env['DISNODO_RUNTIME_INHERITED'];
  delete process.env['DISNODO_RUNTIME_INHERITED'];
  if (!listed) return;
  const parsed: unknown = JSON.parse(listed);
  if (!Array.isArray(parsed)) return;
  const descriptors = parsed.filter(
    (entry): entry is Descriptor =>
      Array.isArray(entry) && typeof entry[0] === 'number' && typeof entry[1] === 'string',
  );
  log('closed', closeInherited(descriptors), 'descriptors left open by the app');
}

async function main(): Promise<void> {
  closeWhatTheAppLeft();
  const dir = process.env['DISNODO_RUNTIME_DIR'];
  if (!dir) throw new Error('DISNODO_RUNTIME_DIR is not set');
  const build = process.env['DISNODO_RUNTIME_BUILD'] ?? 'unknown';
  // Read before anything else, then dropped from the environment the sessions never see anyway.
  delete process.env['DISNODO_RUNTIME_DIR'];
  delete process.env['DISNODO_RUNTIME_BUILD'];
  const key = await readKey();
  const server = new RuntimeServer({
    paths: runtimePaths(dir),
    key,
    build,
    log,
    onExit: () => {
      log('exited');
      process.exit(0);
    },
  });
  key.fill(0);
  if (!(await server.start())) {
    log('another runtime already serves this folder; exiting');
    process.exit(0);
  }
  // Detached from the app and from any terminal: a hangup is not this process's to act on.
  process.on('SIGHUP', () => {
    log('ignored SIGHUP');
  });
  process.on('SIGTERM', () => {
    void server.stop();
  });
  process.on('SIGINT', () => {
    void server.stop();
  });
}

main().catch((error: unknown) => {
  log('failed to start:', error);
  process.exit(1);
});
