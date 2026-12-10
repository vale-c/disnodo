#!/usr/bin/env node
// Holds each source file over its max-lines limit to its current size, in
// eslint-max-lines-baseline.json. Run it after a baselined file shrinks: its entry drops to the
// new count, and is removed once the file is within the limit. It never raises an entry or adds
// a file, so a file that grew must be split. `--seed` records every file over its limit, for
// when the limits change.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { maxLines, maxLinesRule } from '../eslint.config.js';

const root = join(import.meta.dirname, '..');
const baselinePath = join(root, 'eslint-max-lines-baseline.json');
const seed = process.argv.includes('--seed');

// With a limit of 0 the rule reports every file's count, and it counts exactly as lint does.
const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser },
    rules: maxLinesRule(0),
  },
});
const results = await eslint.lintFiles(['src/**/*.{ts,tsx}', 'e2e/**/*.{ts,tsx}']);

/** @type {Record<string, number>} */
const previous = seed ? {} : JSON.parse(readFileSync(baselinePath, 'utf8'));
/** @type {Record<string, number>} */
const next = {};
for (const { filePath, messages } of results.sort((a, b) => (a.filePath < b.filePath ? -1 : 1))) {
  const file = relative(root, filePath).split(sep).join('/');
  const fatal = messages.find((message) => message.fatal);
  if (fatal) throw new Error(`${file}:${String(fatal.line)}: ${fatal.message}`);
  const report = messages.find((message) => message.ruleId === 'max-lines')?.message;
  const count = report === undefined ? 0 : Number(/\((\d+)\)/.exec(report)?.[1]);
  if (Number.isNaN(count)) throw new Error(`${file}: no line count in "${String(report)}"`);
  if (count <= (file.endsWith('.tsx') ? maxLines.tsx : maxLines.ts)) continue;
  const held = seed ? count : previous[file];
  if (held !== undefined) next[file] = Math.min(held, count);
}
writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
