import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { branchNameFor } from '@shared/workspace';

const gitAccepts = (name: string) => {
  try {
    return (
      execFileSync('git', ['check-ref-format', '--branch', name], { encoding: 'utf8' }).trim() ===
      name
    );
  } catch {
    return false;
  }
};

describe('branchNameFor', () => {
  it('keeps a name Git accepts exactly, case and folders included', () => {
    for (const name of ['Feature/Login', 'fix/AUTH-12_cookie', 'release/1.4', 'a.b-c', 'émoji-ü']) {
      expect(gitAccepts(name)).toBe(true);
      expect(branchNameFor(name)).toBe(name);
    }
  });

  it('makes the fewest changes Git needs, and always a name Git accepts', () => {
    const cases: [string, string][] = [
      ['Fix the login', 'Fix-the-login'],
      ['  feat / new   thing ', 'feat/new-thing'],
      ['a..b', 'a.b'],
      ['fix//double/', 'fix/double'],
      ['.hidden/x.lock', 'hidden/x'],
      ['what?*[now]~^:', 'whatnow]'],
      ['back\\slash', 'backslash'],
      ['at@{1}', 'at@1}'],
      ['-flag', 'flag'],
      ['ends.', 'ends'],
    ];
    for (const [typed, made] of cases) {
      expect(branchNameFor(typed)).toBe(made);
      expect(gitAccepts(made)).toBe(true);
    }
    for (const nothing of ['', '   ', '@', 'HEAD', '..', '/', '~^:']) {
      expect(branchNameFor(nothing)).toBe('');
    }
  });
});
