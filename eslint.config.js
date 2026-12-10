// @ts-check
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Lines of code a source file may hold; blank lines and comments do not count. */
export const maxLines = { ts: 300, tsx: 400 };

/** Shared with scripts/max-lines-baseline.mjs, so the baseline counts lines as lint does. */
export const maxLinesRule = (/** @type {number} */ max) => ({
  'max-lines': ['error', { max, skipBlankLines: true, skipComments: true }],
});

/** Files over their limit when it arrived, each held to the count it had then. */
const maxLinesBaseline = /** @type {Record<string, number>} */ (
  JSON.parse(readFileSync(join(import.meta.dirname, 'eslint-max-lines-baseline.json'), 'utf8'))
);

/** Forbids imports that would cross an architectural boundary. */
const boundary = (/** @type {string[]} */ group, /** @type {string} */ message) => ({
  'no-restricted-imports': ['error', { patterns: [{ group, message }] }],
});

/** Only the IPC router and the preload bridge speak to Electron's IPC. */
const ipcImport = {
  selector:
    "ImportDeclaration[source.value='electron'] > ImportSpecifier[imported.name=/^(ipcMain|ipcRenderer|contextBridge)$/]",
  message:
    'Register handlers through IpcRouter (src/main/ipc.ts) and expose them in src/preload/index.ts, so every channel validates its sender and payload.',
};

/** One function hands an address to the system, after checking that it is a web address. */
const outsideOpen = {
  selector: "MemberExpression[property.name='openExternal']",
  message:
    'Open an address through openInBrowser (src/main/browser.ts), which hands over only http and https.',
};

/** Nothing the runtime owns is removed by force or with its contents. */
const destructive = [
  ...['callee.name', 'callee.property.name'].map((callee) => ({
    selector: `CallExpression[${callee}=/^(rm|rmSync|rmdir|rmdirSync)$/] Property[key.name='recursive']`,
    message:
      'Remove an empty directory with rmdir. A recursive removal can take work the user never saw.',
  })),
  {
    selector: 'Literal[value=/^(--force|-f|-D|--hard)$/]',
    message: 'No default force: let Git refuse, and show the user why.',
  },
];

export default tseslint.config(
  {
    ignores: [
      'out/',
      'dist/',
      '.audit/',
      'release/',
      'test-results/',
      'playwright-report/',
      '.claude/',
      '.agents/',
      '.codex/',
      '.gemini/',
      '.impeccable/',
    ],
  },
  // A disable comment that silences nothing fails lint, so none outlives the code it excused.
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      eqeqeq: ['error', 'always'],
      // A switch on a union names every member and has no default, so a new member fails
      // the build at each switch that must decide what it means.
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { allowDefaultCaseForExhaustiveSwitch: false, considerDefaultExhaustiveForUnions: false },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['fixtures/preview-app/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: boundary(
      ['electron', 'react', 'react-dom', '**/main/**', '**/renderer/**', '**/preload/**'],
      'The core must stay independent of Electron, React and the desktop layers.',
    ),
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: boundary(
      ['electron', 'react', 'node:*', '**/core/**', '**/main/**', '**/renderer/**'],
      'Shared contracts are runtime-neutral: no Electron, React, Node or layer imports.',
    ),
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...boundary(
        ['electron', 'node:*', '**/core/**', '**/main/**'],
        'The renderer reaches the runtime only through the preload API.',
      ),
    },
  },
  {
    files: ['src/main/**/*.ts', 'src/core/**/*.ts', 'e2e/**/*.ts', '*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  // A later block replaces an earlier one's options for the same rule, so each
  // file matches at most one of these four.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/core/**', 'src/main/**', 'src/preload/index.ts'],
    rules: { 'no-restricted-syntax': ['error', ipcImport, outsideOpen] },
  },
  {
    files: ['src/core/**/*.ts', 'src/main/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'src/core/environment/fixture.ts',
      'src/main/ipc.ts',
      'src/main/browser.ts',
    ],
    rules: { 'no-restricted-syntax': ['error', ipcImport, ...destructive, outsideOpen] },
  },
  {
    files: ['src/main/ipc.ts'],
    rules: { 'no-restricted-syntax': ['error', ...destructive, outsideOpen] },
  },
  {
    files: ['src/main/browser.ts'],
    rules: { 'no-restricted-syntax': ['error', ipcImport, ...destructive] },
  },
  {
    files: ['**/*.test.ts', 'e2e/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  // Too many lines: split the file by responsibility into modules that each own one job.
  // Don't compress it to fit: no denser lines, no merged functions, no dropped tests.
  // A file in eslint-max-lines-baseline.json may not grow past its entry. After one shrinks,
  // `node scripts/max-lines-baseline.mjs` lowers its entry, and removes it under the limit.
  { files: ['src/**/*.ts', 'e2e/**/*.ts'], rules: maxLinesRule(maxLines.ts) },
  { files: ['src/**/*.tsx', 'e2e/**/*.tsx'], rules: maxLinesRule(maxLines.tsx) },
  ...Object.entries(maxLinesBaseline).map(([file, max]) => ({
    files: [file],
    rules: maxLinesRule(max),
  })),
);
