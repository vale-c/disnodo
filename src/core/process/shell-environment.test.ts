import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loginShellEnvironment } from './shell-environment';

let directory: string;
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** A shell whose profile adds to PATH and prints noise, as real profiles do. */
async function shellScript(body: string): Promise<string> {
  directory = await mkdtemp(join(tmpdir(), 'disnodo-shell-'));
  const file = join(directory, 'shell.sh');
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

describe('login shell environment', () => {
  it('reads what the login profile sets up, ignoring what it prints', async () => {
    const shell = await shellScript(
      // Runs the command it is given (the last argument), without any system profile.
      'echo "welcome to the profile"; export PATH="/opt/profile/bin:$PATH" FROM_PROFILE=1; for command; do :; done; exec /bin/sh -c "$command"',
    );
    const env = await loginShellEnvironment({
      shell,
      base: { PATH: '/usr/bin:/bin', KEEP: 'yes' },
      nodePath: process.execPath,
    });
    expect(env['PATH']).toBe('/opt/profile/bin:/usr/bin:/bin');
    expect(env['FROM_PROFILE']).toBe('1');
    expect(env['KEEP']).toBe('yes');
    expect(env['ELECTRON_RUN_AS_NODE']).toBeUndefined();
  });

  it('falls back to the inherited environment when the shell fails or hangs', async () => {
    const base = { PATH: '/usr/bin:/bin' };
    const broken = await shellScript('exit 3');
    expect(await loginShellEnvironment({ shell: broken, base, nodePath: process.execPath })).toBe(
      base,
    );
    await rm(directory, { recursive: true });
    const hanging = await shellScript('sleep 30');
    const began = Date.now();
    expect(
      await loginShellEnvironment({
        shell: hanging,
        base,
        nodePath: process.execPath,
        timeoutMs: 300,
      }),
    ).toBe(base);
    expect(Date.now() - began).toBeLessThan(2_000);
    expect(
      await loginShellEnvironment({
        shell: '/nonexistent/shell',
        base,
        nodePath: process.execPath,
      }),
    ).toBe(base);
  });

  it('stops reading a profile that prints without end', async () => {
    const base = { PATH: '/usr/bin:/bin' };
    const flooding = await shellScript('yes "noise from the profile"');
    const began = Date.now();
    expect(await loginShellEnvironment({ shell: flooding, base, nodePath: process.execPath })).toBe(
      base,
    );
    // Well before the 10-second timeout.
    expect(Date.now() - began).toBeLessThan(5_000);
  });
});
