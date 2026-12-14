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

/** Lists every bundled package's licence next to the code it ships in. */
const license = { fileName: 'third-party-licenses.md' };

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: { license },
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
    build: {
      license,
      // electron-vite leaves output unminified; the renderer parses it on every launch.
      minify: true,
      // Font URLs must stay on the app origin to pass the renderer's CSP.
      assetsInlineLimit: (file) => (/\.woff2?$/i.test(file) ? false : undefined),
    },
  },
});
