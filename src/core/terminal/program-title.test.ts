import { describe, expect, it } from 'vitest';
import { programTitle } from './program-title';

const cwd = '/work/proj/in-fixtures-preview-app-message.js';

describe('programTitle', () => {
  it("drops Codex's spinner frame and the folder it appends", () => {
    expect(
      programTitle('⠦ Add Made with care footer | in-fixtures-preview-app-message.js', cwd),
    ).toBe('Add Made with care footer');
    expect(programTitle('Polish preview fixture page | in-fixtures-preview-a...', cwd)).toBe(
      'Polish preview fixture page',
    );
  });

  it("drops Claude Code's star", () => {
    expect(programTitle('✳ Preview app message and subtitle', cwd)).toBe(
      'Preview app message and subtitle',
    );
  });

  it('keeps a bar that does not name the folder', () => {
    expect(programTitle('vim | notes.md', cwd)).toBe('vim | notes.md');
    expect(programTitle('a | in-fixtures', cwd)).toBe('a | in-fixtures');
  });

  it('keeps an ordinary title as it is', () => {
    expect(programTitle('bash', cwd)).toBe('bash');
    expect(programTitle('-bash', cwd)).toBe('-bash');
  });
});
