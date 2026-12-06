import { describe, expect, it } from 'vitest';
import { workspaceSlug } from '@shared/workspace';
import { displayPath } from './naming';

describe('workspace slugs', () => {
  it('makes a branch and folder name Git accepts from what the user typed', () => {
    expect(workspaceSlug('Fix login bug')).toBe('fix-login-bug');
    expect(workspaceSlug('  Ünïcode  café ')).toBe('unicode-cafe');
    expect(workspaceSlug('feature/new UI!')).toBe('feature-new-ui');
    expect(workspaceSlug('-leading and trailing.')).toBe('leading-and-trailing');
    expect(workspaceSlug('a..b')).toBe('a.b');
    expect(workspaceSlug('release.lock')).toBe('release-lock');
    expect(workspaceSlug('🙂')).toBe('');
    expect(workspaceSlug('x'.repeat(80))).toHaveLength(60);
  });

  it('abbreviates the home directory', () => {
    expect(displayPath('/home/a/code/app', '/home/a')).toBe('~/code/app');
    expect(displayPath('/home/a', '/home/a')).toBe('~');
    expect(displayPath('/home/ab/app', '/home/a')).toBe('/home/ab/app');
  });
});
