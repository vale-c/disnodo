import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diagnoseProviders, probeVersion, versionIn } from './diagnostics';

let root: string;
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function script(name: string, body: string, mode = 0o755): Promise<string> {
  const file = join(root, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, mode);
  return file;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('provider diagnostics', () => {
  it('reads the version, and a failure as unknown with what it said', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-diagnose-'));
    const env = { PATH: `${root}:/usr/bin:/bin` };
    expect(await probeVersion(await script('a', 'echo "2.1.3 (Claude Code)"'), env)).toEqual({
      kind: 'known',
      text: '2.1.3',
    });
    expect(await probeVersion(await script('b', 'echo boom >&2; exit 2'), env)).toEqual({
      kind: 'unknown',
      reason: 'b --version exited with 2: boom',
    });
    expect(await probeVersion(await script('c', 'echo hello'), env)).toMatchObject({
      kind: 'unknown',
    });
    expect(versionIn('\x1b[1mcodex-cli v0.98.0-alpha.1\x1b[0m')).toBe('0.98.0-alpha.1');
  });

  it('ends the whole process group of a version call that does not answer', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-diagnose-'));
    const pidFile = join(root, 'pid');
    // A program that starts a session instead: it and what it started hang.
    const file = await script('hang', `/bin/sleep 60 & echo $! > ${pidFile}; wait`);
    expect(await probeVersion(file, { PATH: `${root}:/usr/bin:/bin` }, 300)).toEqual({
      kind: 'unknown',
      reason: 'hang --version did not answer within 0.3 s.',
    });
    const pid = Number(await readFile(pidFile, 'utf8'));
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it('stops what a version call left running after it answered', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-diagnose-'));
    const pidFile = join(root, 'pid');
    const file = await script(
      'leaves',
      `/bin/sleep 60 </dev/null >/dev/null 2>&1 & echo $! > ${pidFile}; echo 1.2.3`,
    );
    expect(await probeVersion(file, { PATH: `${root}:/usr/bin:/bin` })).toEqual({
      kind: 'known',
      text: '1.2.3',
    });
    const pid = Number(await readFile(pidFile, 'utf8'));
    await expect.poll(() => alive(pid)).toBe(false);
  });

  it('says why an agent is missing', async () => {
    root = await mkdtemp(join(tmpdir(), 'disnodo-diagnose-'));
    await script('claude', 'echo 1.0.0', 0o644);
    const byId = Object.fromEntries(
      (await diagnoseProviders({ PATH: root })).map(({ id, install }) => [id, install]),
    );
    expect(byId['claude']).toMatchObject({
      kind: 'missing',
      reason: `${join(root, 'claude')} is not executable.`,
    });
    expect(byId['codex']).toMatchObject({
      kind: 'missing',
      reason: "codex is not on your login shell's PATH.",
    });
  });
});
