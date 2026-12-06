// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Forbids imports that would cross an architectural boundary. */
const boundary = (/** @type {string[]} */ group, /** @type {string} */ message) => ({
  'no-restricted-imports': ['error', { patterns: [{ group, message }] }],
});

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
    files: [
      'src/main/**/*.ts',
      'src/core/**/*.ts',
      'e2e/**/*.ts',
      'fixtures/**/*.ts',
      '*.config.ts',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.test.ts', 'e2e/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
);
