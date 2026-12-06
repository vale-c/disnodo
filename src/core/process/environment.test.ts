import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { childEnvironment } from './environment';

describe('child environment', () => {
  it('drops every variable Git treats as local to a repository', async () => {
    const { stdout } = await promisify(execFile)('git', ['rev-parse', '--local-env-vars'], {
      cwd: tmpdir(),
      env: { PATH: process.env['PATH'] },
    });
    const local = stdout.trim().split('\n');
    expect(local).toContain('GIT_DIR');
    const kept = ['PATH', 'HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_AUTHOR_NAME'];
    const injected = ['GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_KEY_12'];
    const base = Object.fromEntries([...local, ...injected, ...kept].map((key) => [key, 'x']));
    expect(Object.keys(childEnvironment(base)).sort()).toEqual([...kept].sort());
  });
});
