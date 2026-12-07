import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    // Vitest reads a stylesheet as empty unless it is processed; the contrast test reads the tokens.
    css: { include: [/tokens\.css/, /timetable\.css/] },
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
