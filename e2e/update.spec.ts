import { once } from 'node:events';
import { chmod, readFile, readdir, readlink, truncate } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { answerConfirmations, askedConfirmations } from './launch';
import { openDockTab, typeInTerminal, waitForTerminal } from './ui';
import {
  debuggerPort,
  makeUpdateFixture,
  newVersion,
  oldVersion,
  profilePid,
  reconnect,
  sha512,
} from './update-fixture';
import { launchWorkspace } from './workspace';

test.skip(
  process.platform !== 'linux' || process.env['DISNODO_TEST_UPDATES'] !== '1',
  'Runs two real Linux AppImages. Use pnpm test:updates on a host with FUSE.',
);

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const about = (page: Page) => settings(page).getByRole('tabpanel', { name: 'About' });

async function openAbout(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'About' }).click();
  return about(page);
}

async function closeAbout(page: Page) {
  await settings(page).getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
}

test('updates a running AppImage and restarts into the verified release', async () => {
  test.setTimeout(300_000);
  const fixture = await makeUpdateFixture();
  const { current, userDataDir } = fixture;
  try {
    const launched = await launchWorkspace(fixture.env, {
      executable: current,
      userDataDir,
      keepUserData: true,
      chromiumArgs: [`--user-data-dir=${userDataDir}`],
      session: 'Claude Code',
    });
    try {
      const { app, window: page } = launched;
      const before = await debuggerPort(userDataDir);
      const oldPid = await profilePid(userDataDir);
      const running = await openAbout(page);
      await expect(running).toContainText(oldVersion);
      await running.getByRole('button', { name: 'Check for updates' }).click();
      await expect(running).toContainText(/up to date/i);

      fixture.publish(true);
      await running.getByRole('button', { name: 'Check for updates' }).click();
      await expect(running).toContainText(newVersion);
      await running.getByRole('button', { name: 'Download update' }).click();
      await expect(running).toContainText(/couldn.t download|download failed|try again/i, {
        timeout: 45_000,
      });
      expect(await sha512(current)).toBe(fixture.previousHash);
      expect(await profilePid(userDataDir)).toBe(oldPid);

      fixture.publish();
      await running.getByRole('button', { name: /retry|try again/i }).click();
      await expect(running).toContainText(/downloading/i);
      const restart = running.getByRole('button', { name: 'Restart', exact: true });
      await expect(restart).toBeVisible({ timeout: 45_000 });
      await expect(running).toContainText(/ready to install on restart/i);
      await expect(running).toContainText(oldVersion);
      expect(await sha512(current)).toBe(fixture.previousHash);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme);
        await running.screenshot({
          path: test.info().outputPath(`about-update-${colorScheme}.png`),
        });
      }

      await answerConfirmations(app, 0);
      await restart.click();
      await expect
        .poll(() => askedConfirmations(app))
        .toEqual([expect.stringMatching(/finish your work/i)]);
      await closeAbout(page);
      await typeInTerminal(page, 'sh echo still-running-$((40+2))');
      await waitForTerminal(page, /still-running-42/);
      await typeInTerminal(page, 'quit');
      await waitForTerminal(page, /bye/);

      await openDockTab(page, 'Files');
      await page
        .getByRole('list', { name: 'Files' })
        .getByRole('button', { name: 'README.md' })
        .click();
      const editor = page.getByRole('textbox', { name: 'Contents of README.md' });
      await expect(editor).toBeFocused();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('Unsaved draft');
      await openAbout(page);
      await answerConfirmations(app, 0);
      await restart.click();
      await expect
        .poll(() => askedConfirmations(app))
        .toEqual([expect.stringMatching(/finish your work/i)]);
      await closeAbout(page);
      await expect(editor).toContainText('Unsaved draft');
      await editor.click();
      await page.keyboard.press('Control+s');
      await expect
        .poll(() => readFile(join(launched.worktree, 'README.md'), 'utf8'))
        .toContain('Unsaved draft');
      await openAbout(page);

      await answerConfirmations(app, 1);
      await restart.click();
      await expect
        .poll(() => askedConfirmations(app))
        .toEqual([expect.stringMatching(/restart disnodo/i)]);
      await expect(restart).toBeVisible();
      expect(await profilePid(userDataDir)).toBe(oldPid);
      expect(await sha512(current)).toBe(fixture.previousHash);

      await answerConfirmations(app, 0);
      const cached = join(fixture.env.XDG_CACHE_HOME, 'disnodo-updater', 'pending');
      const cachedImage = (await readdir(cached)).find((name) => name.endsWith('.AppImage'));
      expect(cachedImage).toBeDefined();
      await truncate(join(cached, cachedImage!), 4096);
      await restart.click();
      await expect(running).toContainText(/the downloaded update failed verification/i);
      expect(await sha512(current)).toBe(fixture.previousHash);
      expect(await profilePid(userDataDir)).toBe(oldPid);
      await running.getByRole('button', { name: 'Retry' }).click();
      await expect(restart).toBeVisible({ timeout: 45_000 });

      await chmod(dirname(current), 0o555);
      try {
        await restart.click();
        await expect(running).toContainText(/couldn.t install the update/i);
        expect(await sha512(current)).toBe(fixture.previousHash);
        expect(await profilePid(userDataDir)).toBe(oldPid);
      } finally {
        await chmod(dirname(current), 0o755);
      }

      const exited = once(app.process(), 'exit');
      await running.getByRole('button', { name: 'Retry' }).click();
      expect(await exited).toEqual([0, null]);

      const restarted = await reconnect(userDataDir, before);
      try {
        expect(await profilePid(userDataDir)).not.toBe(oldPid);
        expect(await sha512(current)).toBe(fixture.nextHash);
        const context = restarted.contexts()[0]!;
        const restartedPage = context.pages()[0] ?? (await context.waitForEvent('page'));
        const newAbout = await openAbout(restartedPage);
        await expect(newAbout).toContainText(newVersion);
        await expect(newAbout).not.toContainText(oldVersion);
        expect(await readFile(join(launched.worktree, 'README.md'), 'utf8')).toContain(
          'Unsaved draft',
        );
        await newAbout.getByRole('button', { name: 'Check for updates' }).click();
        await expect(newAbout).toContainText(/up to date/i);
      } finally {
        const session = await restarted.newBrowserCDPSession();
        await session.send('Browser.close').catch(() => undefined);
        await restarted.close();
      }
      await expect
        .poll(() => readlink(join(userDataDir, 'SingletonLock')).catch(() => ''))
        .toBe('');
    } finally {
      await launched.close();
    }
  } finally {
    await fixture.dispose();
  }
});
