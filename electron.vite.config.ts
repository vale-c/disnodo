import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const shared = resolve(import.meta.dirname, 'src/shared');

/** Shown in Settings, so a report names the exact build. A release sets the version before it builds. */
function buildInfo(): { version: string; commit: string } {
  const { version } = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
  ) as { version: string };
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    // A source archive has no Git history.
  }
  return { version, commit };
}

const build = buildInfo();

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    // A session runtime started by another build is replaced once it holds no sessions.
    define: { __DISNODO_BUILD__: JSON.stringify(build) },
    // The `disnodo` command agents run in their terminals is built beside the app.
    build: {
      rolldownOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          cli: resolve(import.meta.dirname, 'src/main/cli.ts'),
          // The detached process that keeps sessions running after the app quits.
          runtime: resolve(import.meta.dirname, 'src/main/runtime.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      // Sandboxed preload scripts cannot be ES modules.
      rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    resolve: { alias: { '@shared': shared } },
    plugins: [react()],
    define: { __DISNODO_BUILD__: JSON.stringify(build) },
    // electron-vite leaves output unminified; the renderer parses it on every launch.
    build: { minify: true },
  },
});
