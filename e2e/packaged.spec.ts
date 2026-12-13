import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openedInBrowser } from './launch';
import { typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace } from './workspace';

test.skip(
  process.env['DISNODO_TEST_PACKAGED'] !== '1',
  'Runs against a packaged build; use pnpm test:package',
);

test('the packaged app runs a real shell and quits cleanly', async () => {
  const launched = await launchWorkspace({}, { executable: packagedExecutable() });
  try {
    const { app, window: page } = launched;
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true);
    expect(await app.evaluate(({ app: electronApp }) => electronApp.getVersion())).toBe(
      (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version,
    );
    expect(page.url()).toBe('app://disnodo/index.html');
    await typeInTerminal(page, 'echo packaged-$((40 + 2))');
    await waitForTerminal(page, /packaged-42/);
    if (
      process.platform === 'darwin' ||
      (process.platform === 'linux' && !process.env['DISNODO_PACKAGED_EXECUTABLE'])
    ) {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('tab', { name: 'About' }).click();
      const about = page.getByRole('tabpanel', { name: 'About' });
      await expect(about).toBeVisible();
      await expect(about.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
      if (process.platform === 'darwin') {
        await expect(about).toContainText('Download and install macOS updates manually.');
        await about.getByRole('button', { name: 'Open GitHub Releases' }).click();
        await expect
          .poll(() => openedInBrowser(app))
          .toEqual(['https://github.com/vale-c/disnodo/releases']);
      }
    }
  } finally {
    await launched.close();
  }
});

function packagedExecutable(): string {
  const given = process.env['DISNODO_PACKAGED_EXECUTABLE'];
  if (given) return given;
  const arch = process.arch === 'x64' ? '' : `-${process.arch}`;
  switch (process.platform) {
    case 'linux':
      return join('release', `linux${arch}-unpacked`, 'disnodo');
    case 'darwin':
      return join('release', `mac${arch}`, 'Disnodo.app', 'Contents', 'MacOS', 'Disnodo');
    case 'win32':
    case 'aix':
    case 'android':
    case 'cygwin':
    case 'freebsd':
    case 'haiku':
    case 'netbsd':
    case 'openbsd':
    case 'sunos':
      throw new Error(`No packaged build for ${process.platform}`);
  }
}
