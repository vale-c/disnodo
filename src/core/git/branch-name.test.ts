import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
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

it('keeps a name Git accepts exactly, and makes anything else one Git accepts or nothing', () => {
  for (const name of ['Feature/Login', 'fix/AUTH-12_cookie', 'release/1.4', 'émoji-ü']) {
    expect(branchNameFor(name)).toBe(name);
  }
  expect(branchNameFor('Fix the login')).toBe('Fix-the-login');
  for (const typed of [
    '  feat / new   thing ',
    'a..b',
    '.hidden/x.lock',
    'what?*[now]~^:',
    'at@{1}',
    '-flag',
    'ends.',
  ]) {
    expect(gitAccepts(branchNameFor(typed)), typed).toBe(true);
  }
  for (const nothing of ['', '@', 'HEAD', '..', '~^:']) expect(branchNameFor(nothing)).toBe('');
});
