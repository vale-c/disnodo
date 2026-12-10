// The persistent session runtime, started detached in Node mode. It must not import Electron.
import { accessSync, constants } from 'node:fs';
import {
  closeInherited,
  inheritableDescriptors,
  type Descriptor,
} from '../core/runtime/descriptors';
import { runtimePaths } from '../core/runtime/endpoint';
import { RuntimeServer } from '../core/runtime/runtime-server';

const log = (...args: unknown[]) => {
  console.log(new Date().toISOString(), `[runtime ${process.pid}]`, ...args);
};

/**
 * Chromium's caches and pipes, handed down by accident: held open, they kept the next run of the
 * app from starting.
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

/**
 * Under an AppImage this starts from the app's own mount, which must end with the app. Having
 * closed every descriptor an exec would pass on, it becomes the private copy's runtime. Its pid,
 * scope and log stay.
 */
function handOff(): void {
  const copy = process.env['DISNODO_RUNTIME_EXEC'];
  if (!copy) return;
  delete process.env['DISNODO_RUNTIME_EXEC'];
  delete process.env['DISNODO_RUNTIME_INHERITED'];
  // The app's AppImage set these for itself; the copy sets its own.
  const appDir = process.env['APPDIR'];
  delete process.env['APPDIR'];
  delete process.env['APPIMAGE'];
  delete process.env['ARGV0'];
  delete process.env['OWD'];
  const libraries = process.env['LD_LIBRARY_PATH']
    ?.split(':')
    .filter(
      (dir) =>
        dir !== '' && (appDir === undefined || (dir !== appDir && !dir.startsWith(`${appDir}/`))),
    );
  if (libraries?.length) process.env['LD_LIBRARY_PATH'] = libraries.join(':');
  else delete process.env['LD_LIBRARY_PATH'];
  if (process.execve === undefined) throw new Error('this Electron cannot replace its process');
  // A failed exec aborts Electron with a core dump; refuse a missing or noexec copy here instead.
  accessSync(copy, constants.X_OK);
  log('becomes', copy);
  // Including what this process opened itself, such as the asar and V8 snapshot. Only the log
  // goes along.
  closeInherited(inheritableDescriptors([]));
  process.execve(
    copy,
    [
      copy,
      '-e',
      `require(require('path').join(process.resourcesPath, 'app.asar/out/main/runtime.js'))`,
    ],
    process.env,
  );
}

async function main(): Promise<void> {
  handOff();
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
