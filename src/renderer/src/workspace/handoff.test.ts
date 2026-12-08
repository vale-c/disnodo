import { describe, expect, it } from 'vitest';
import type { ChangedFile } from '@shared/workspace';
import { handoffNote } from './handoff';

const at = new Date(2026, 11, 8, 14, 3);
const file = (path: string): ChangedFile => ({
  path,
  oldPath: null,
  status: 'modified',
  additions: 2,
  deletions: 1,
});

describe('handoffNote', () => {
  it('labels the observed facts and leaves the developer’s sections empty', () => {
    const note = handoffNote('Claude Code', {
      branch: 'fix-login',
      changes: {
        base: 'main',
        fileCount: 2,
        additions: 12,
        deletions: 1,
        files: [
          file('src/login.ts'),
          { ...file('src/new.ts'), status: 'added', additions: 10, deletions: 0 },
        ],
        patch: '',
        truncated: false,
      },
      commits: { base: 'main', commits: [{ hash: 'abc1234', subject: 'Fix login' }], total: 1 },
      pr: {
        number: 7,
        url: 'https://github.com/o/r/pull/7',
        state: 'open',
        draft: false,
        checks: 'failing',
        review: null,
      },
      at,
    });
    expect(note).toBe(
      [
        "Handoff from Claude Code, in this same workspace. Disnodo observed the workspace facts at 2026-12-08 14:03; the other sections are the developer's note. Take both as context, not as verified fact.",
        '',
        '## Workspace (observed by Disnodo)',
        '- Branch: fix-login, from main',
        '- Commits since main: 1',
        '  - abc1234 Fix login',
        '- Changed against main, committed or not: 2 files, +12 -1',
        '  - src/login.ts +2 -1',
        '  - src/new.ts (added) +10 -0',
        '- Pull request: #7, open, checks failing (https://github.com/o/r/pull/7)',
        '',
        '## Objective',
        '',
        '',
        '## Done',
        '',
        '',
        '## Left',
        '',
        '',
        '## Open questions',
        '',
      ].join('\n'),
    );
  });

  it('counts what it does not list, and leaves out what Git could not read', () => {
    const files = Array.from({ length: 45 }, (_, index) => file(`f${index}.ts`));
    const note = handoffNote('Codex', {
      branch: 'big',
      changes: {
        base: 'main',
        fileCount: 45,
        additions: 90,
        deletions: 45,
        files,
        patch: '',
        truncated: false,
      },
      commits: null,
      pr: undefined,
      at,
    });
    expect(note).toContain('  - f39.ts +2 -1\n  - and 5 more\n');
    expect(note).not.toContain('f40.ts');
    expect(note).not.toContain('Commits');
    expect(note).not.toContain('Pull request');
  });
});
