import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { findFreePort, waitForHttp } from '../core/process/network';
import { OwnedProcess } from '../core/process/owned-process';
import { shellQuote } from '../core/process/shell';

const startupTimeoutMs = 30_000;

/**
 * Serves the controlled preview fixture with Vite (development and tests
 * only). Vite runs on Electron's own Node, so no system Node is required.
 */
export async function startPreviewFixture(
  root: string,
): Promise<{ url: string; process: OwnedProcess }> {
  // Vite's exports map hides its CLI entry, so locate it through the package manifest.
  const manifest = createRequire(import.meta.url).resolve('vite/package.json');
  const vite = join(dirname(manifest), 'bin/vite.js');
  const port = await findFreePort();
  const url = `http://127.0.0.1:${port}/`;
  const command = [
    shellQuote(process.execPath),
    shellQuote(vite),
    shellQuote(root),
    `--host 127.0.0.1 --port ${port} --strictPort --clearScreen false`,
  ].join(' ');
  const owned = await OwnedProcess.start({
    command,
    cwd: root,
    env: { ...definedEnv(process.env), ELECTRON_RUN_AS_NODE: '1' },
  });

  const abort = new AbortController();
  const timeout = setTimeout(() => {
    abort.abort();
  }, startupTimeoutMs);
  void owned.exited.then(() => {
    abort.abort();
  });
  try {
    // Vite's client answers once Vite is ready. A server that took the port
    // first makes Vite exit (--strictPort), which aborts the wait, though one
    // that answers every path could pass in the moment before that exit.
    await waitForHttp(new URL('@vite/client', url).href, abort.signal);
  } catch {
    await owned.stop();
    throw new Error(`Preview fixture did not start:\n${owned.output}`);
  } finally {
    clearTimeout(timeout);
  }
  return { url, process: owned };
}

function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
