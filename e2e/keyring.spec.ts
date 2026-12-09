import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { canIsolateKeyring, isolatedBus } from './keyring';
import { launchApp, type LaunchedApp } from './launch';
import { answerConfirmations } from './quit-helpers';
import { killRuntimes } from './runtime-helpers';
import { testShellEnv } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

// The key of sessions that keep running is kept only where a keyring encrypts it. Each test has
// a session bus, and a keyring when it needs one, of its own.

test.skip(process.platform !== 'linux', 'Linux keyrings only.');
// CI installs both, so there the tests never skip.
test.skip(
  !canIsolateKeyring() && process.env['CI'] === undefined,
  'Needs dbus-daemon and gnome-keyring-daemon.',
);

// A desktop Chromium does not recognise, so it picks its plain-text store by default.
const desktop = { ...testShellEnv, XDG_CURRENT_DESKTOP: 'Hyprland' };

const keyFile = (userDataDir: string) => join(userDataDir, 'runtime', 'runtime-v1.key');

const turnOn = (run: LaunchedApp) =>
  run.window.evaluate(() => window.disnodo.settings.set({ persistentSessions: true }));

test('keeps no key without a keyring, even with a keyring backend selected', async () => {
  const bus = await isolatedBus();
  try {
    // A keyring backend asked for and none answering: Chromium then encrypts with its built-in key.
    const run = await launchApp(
      { ...desktop, DBUS_SESSION_BUS_ADDRESS: bus.address },
      { chromiumArgs: ['--password-store=gnome-libsecret'] },
    );
    try {
      const set = await turnOn(run);
      expect(set.ok ? 'turned on' : set.error).toMatch(/No system keyring/);
      expect(existsSync(keyFile(run.userDataDir))).toBe(false);
    } finally {
      await run.close();
    }
  } finally {
    await bus.close();
  }
});

test('keeps the key in a keyring that runs, and in nothing else once it stops', async () => {
  test.setTimeout(120_000);
  const bus = await isolatedBus();
  const env = { ...desktop, DBUS_SESSION_BUS_ADDRESS: bus.address };
  const repo = await createRepo();
  const runs: LaunchedApp[] = [];
  let userDataDir: string | undefined;
  try {
    await bus.startKeyring();
    // Chromium reports its plain-text store on this desktop, yet encrypts with the keyring.
    const first = await launchApp(env, { keepUserData: true });
    runs.push(first);
    userDataDir = first.userDataDir;
    expect(await turnOn(first)).toMatchObject({ ok: true });
    const project = await addProject(first, repo.root);
    await createWorkspace(first.window, project, 'Kept work');
    await first.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await openTerminal(first.window);
    await expect.poll(() => existsSync(keyFile(userDataDir!))).toBe(true);
    const key = readFileSync(keyFile(userDataDir));
    expect(key.subarray(0, 3).toString('latin1')).toBe('v11');
    await answerConfirmations(first.app, 0);
    const stopped = once(first.app.process(), 'exit');
    await first.window.evaluate(() => window.disnodo.quitAndStopAll());
    await stopped;

    // Without the keyring nothing falls back: the setting says why, and the key stays as it was.
    await bus.stopKeyring();
    const second = await launchApp(env, { keepUserData: true, userDataDir });
    runs.push(second);
    const settings = await second.window.evaluate(() => window.disnodo.settings.get());
    expect(settings.persistentSessions).toMatchObject({
      on: false,
      unavailable: expect.stringMatching(/No system keyring/),
    });
    expect(readFileSync(keyFile(userDataDir))).toEqual(key);
  } finally {
    for (const run of runs) await run.close().catch(() => undefined);
    if (userDataDir) {
      killRuntimes(userDataDir);
      await rm(userDataDir, { recursive: true, force: true });
    }
    await repo.remove();
    await bus.close();
  }
});
