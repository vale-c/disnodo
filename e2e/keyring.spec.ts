import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { canIsolateKeyring, isolatedBus } from './keyring';
import { launchApp, quitApp, sameState, type LaunchedApp } from './launch';
import { openTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

test.skip(process.platform !== 'linux', 'Linux keyrings only.');
// CI installs both, so there the tests never skip.
test.skip(
  !canIsolateKeyring() && process.env['CI'] === undefined,
  'Needs dbus-daemon and gnome-keyring-daemon.',
);

// A desktop Chromium does not recognise, so it picks its plain-text store by default.
const desktop = { XDG_CURRENT_DESKTOP: 'Hyprland' };

const keyFile = (userDataDir: string) => join(userDataDir, 'runtime', 'runtime-v1.key');

const turnOn = (run: LaunchedApp) =>
  run.window.evaluate(() => window.disnodo.settings.set({ persistentSessions: true }));

test('keeps no key without a keyring, even with a keyring backend selected', async () => {
  const bus = await isolatedBus();
  try {
    // With no keyring answering, Chromium would encrypt with its built-in key.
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
  const repo = await createRepo();
  const runs = sameState({ ...desktop, DBUS_SESSION_BUS_ADDRESS: bus.address });
  try {
    await bus.startKeyring();
    // Chromium reports its plain-text store on this desktop, yet encrypts with the keyring.
    const first = await runs.launch();
    const key = keyFile(first.userDataDir);
    expect(await turnOn(first)).toMatchObject({ ok: true });
    const project = await addProject(first, repo.root);
    await createWorkspace(first.window, project, 'Kept work');
    await first.window.getByRole('navigation').getByText('Kept work', { exact: true }).click();
    await openTerminal(first.window);
    await expect.poll(() => existsSync(key)).toBe(true);
    const stored = readFileSync(key);
    expect(stored.subarray(0, 3).toString('latin1')).toBe('v11');
    await quitApp(first, { stopAll: true });

    await bus.stopKeyring();
    const second = await runs.launch();
    const settings = await second.window.evaluate(() => window.disnodo.settings.get());
    expect(settings.persistentSessions).toMatchObject({
      on: false,
      unavailable: expect.stringMatching(/No system keyring/),
    });
    expect(readFileSync(key)).toEqual(stored);
  } finally {
    await runs.dispose();
    await repo.remove();
    await bus.close();
  }
});
