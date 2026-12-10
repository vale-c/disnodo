// The persistent session runtime, started detached in Node mode. It must not import Electron.
import { closeInherited, type Descriptor } from '../core/runtime/descriptors';
import { runtimePaths } from '../core/runtime/endpoint';
import { RuntimeServer } from '../core/runtime/runtime-server';

const log = (...args: unknown[]) => {
  console.log(new Date().toISOString(), `[runtime ${process.pid}]`, ...args);
};

/** Chromium's caches and pipes leak here; held open, they kept the next app run from starting. */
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
  delete process.env['DISNODO_RUNTIME_DIR'];
  delete process.env['DISNODO_RUNTIME_BUILD'];
  const server = new RuntimeServer({
    paths: runtimePaths(dir),
    build,
    log,
    onExit: () => {
      log('exited');
      process.exit(0);
    },
  });
  if (!(await server.start())) {
    log('another runtime already serves this folder; exiting');
    process.exit(0);
  }
  // Detached from the app and any terminal: a hangup is not this process's to act on.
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
