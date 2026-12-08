import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { testShellEnv, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

test.skip(
  process.env['DISNODO_TEST_PACKAGED'] !== '1',
  'Runs against a packaged build; use pnpm test:package',
);

test('the packaged app runs a real shell and quits cleanly', async () => {
  const launched = await launchWorkspace(testShellEnv, { executable: packagedExecutable() });
  try {
    const { app, window: page } = launched;
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true);
    expect(await app.evaluate(({ app: electronApp }) => electronApp.getVersion())).toBe(
      (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version,
    );
    expect(page.url()).toBe('app://disnodo/index.html');
    await typeInTerminal(page, 'echo packaged-$((40 + 2))');
    await waitForTerminal(page, /packaged-42/);
  } finally {
    await launched.close();
  }
});

/**
 * The package to run: DISNODO_PACKAGED_EXECUTABLE, such as an AppImage, or else the unpacked app
 * electron-builder puts in release/ for this platform and architecture.
 */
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
      return join('release', `win${arch}-unpacked`, 'Disnodo.exe');
    default:
      throw new Error(`No packaged build for ${process.platform}`);
  }
}
