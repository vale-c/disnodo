import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp } from './launch';
import { addProject, createWorkspace } from './workspace';

test.skip(process.env['DISNODO_SCREENSHOTS'] !== '1', 'run with `pnpm screenshots`');

const size = { width: 960, height: 625 };
const sidebarWidth = 222;
const prompt =
  'Let me drag the waveform to scrub through a recording. The playhead should follow even when playback is paused.';

async function makeRepo(home: string, name: string): Promise<string> {
  const cwd = join(home, name);
  await mkdir(cwd);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, env: { ...process.env, HOME: home } });
  git('init', '-q', '-b', 'main');
  git(
    '-c',
    'user.name=Disnodo',
    '-c',
    'user.email=e2e@disnodo.invalid',
    'commit',
    '-qm',
    'Initial commit',
    '--allow-empty',
  );
  return cwd;
}

async function widenSidebar(page: Page): Promise<void> {
  const sidebar = await page.locator('#sidebar-panel').boundingBox();
  const divider = await page
    .locator('[role="separator"][aria-controls="sidebar-panel"]')
    .boundingBox();
  if (!sidebar || !divider) throw new Error('Sidebar divider is unavailable');
  const x = divider.x + divider.width / 2;
  const y = divider.y + divider.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + sidebarWidth - sidebar.width, y, { steps: 5 });
  await page.mouse.up();
}

test('capture the README hero', async () => {
  const scratch = join(homedir(), '.cache', 'agent-work');
  await mkdir(scratch, { recursive: true });
  const home = await mkdtemp(join(scratch, 'disnodo-readme-'));
  const shim = await createAgentShim();
  try {
    const launched = await launchApp(
      { ...shim.env, HOME: home },
      {
        userDataDir: join(home, 'profile'),
        chromiumArgs: [
          '--force-device-scale-factor=2',
          '--ozone-override-screen-size=3200,2200',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
        ],
      },
    );
    try {
      const { app, window: page } = launched;
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await app.evaluate(({ BrowserWindow }, { width, height }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(width, height);
      }, size);

      const nightjar = await addProject(launched, await makeRepo(home, 'Nightjar'));
      for (const task of ['Fix blank waveforms', 'Trim import silence', 'Export clip markers']) {
        await createWorkspace(page, nightjar, task);
      }
      const tapeTools = await addProject(launched, await makeRepo(home, 'Tape Tools'));
      await createWorkspace(page, tapeTools, 'Repair WAV headers');

      const settings = await page.evaluate(() =>
        window.disnodo.settings.set({
          theme: 'dark',
          agent: 'claude',
          appearance: {
            lightTheme: 'catppuccin',
            darkTheme: 'catppuccin',
            accent: 'orange',
            taskArtwork: 'orrery',
            density: 'compact',
            uiFont: 'Source Sans 3',
            uiSize: 16,
            monoFont: 'IBM Plex Mono',
          },
        }),
      );
      expect(settings.ok).toBe(true);
      await page.reload();
      await page.getByRole('button', { name: 'New task in Nightjar' }).click();
      const input = page.getByRole('textbox', { name: 'Prompt' });
      await input.fill(prompt);
      await widenSidebar(page);
      await input.focus();
      await page.mouse.move(0, 0);

      await expect(input).toHaveCSS('font-family', /Source Sans 3 Variable/);
      await expect(page.getByRole('button', { name: /Start task/ })).toBeEnabled();
      await expect(page.locator('canvas[data-artwork="orrery"]')).toHaveAttribute(
        'data-scheme',
        'dark',
      );
      await page.screenshot({
        path: '.github/readme/hero.png',
        animations: 'disabled',
        caret: 'hide',
      });
    } finally {
      await launched.close();
    }
  } finally {
    await shim.remove();
    await rm(home, { recursive: true, force: true });
  }
});
