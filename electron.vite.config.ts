import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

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

/**
 * Shiki grammars whose authors grant no licence, so a build must not redistribute them. Each
 * becomes an empty grammar under its own scope, and its files show as plain text. Grammars it
 * embeds, such as C under GLSL, stay.
 */
const unlicensedGrammars = new Map([
  ['dax', 'source.dax'],
  ['dream-maker', 'source.dm'],
  ['glsl', 'source.glsl'],
  ['tcl', 'source.tcl'],
]);

function withoutUnlicensedGrammars(): Plugin {
  const grammarFile = /\/@shikijs\/langs\/dist\/([\w-]+)\.mjs$/;
  return {
    name: 'disnodo:without-unlicensed-grammars',
    transform(code, id) {
      const name = grammarFile.exec(id)?.[1];
      const scopeName = name === undefined ? undefined : unlicensedGrammars.get(name);
      if (name === undefined || scopeName === undefined) return null;
      const embedded = [...code.matchAll(/^import (\w+) from '\.\/[\w-]+\.mjs'$/gm)];
      const empty = JSON.stringify({ name, scopeName, patterns: [], repository: {} });
      return [
        ...embedded.map(([line]) => line),
        `export default [${[...embedded.map(([, local]) => `...${local}`), empty].join(', ')}];`,
      ].join('\n');
    },
  };
}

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
    plugins: [react(), withoutUnlicensedGrammars()],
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
