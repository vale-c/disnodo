import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp } from './launch';
import { waitForPreview } from './preview-helpers';
import { openTerminal, typeInTerminal, waitForTerminal } from './ui';
import { addProject, approveRecipe, createWorkspace, viteCommand } from './workspace';

/**
 * Regenerates the README screenshots in .github/readme/ (`pnpm screenshots`).
 * Skipped in the normal end-to-end run. The app runs with a throwaway home
 * directory and a plain bash, so no user name, host name or private path
 * appears in the images.
 */
test.skip(process.env['DISNODO_SCREENSHOTS'] !== '1', 'run with `pnpm screenshots`');

interface Capture {
  readonly window: string;
  readonly width: number;
  readonly views: readonly { x: number; y: number; width: number; height: number; image: string }[];
}

/**
 * Headless Chromium ignores `nativeTheme`, so emulate the media feature in the
 * window and in every preview page.
 */
async function useColorScheme(
  app: ElectronApplication,
  page: Page,
  theme: 'light' | 'dark',
): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await app.evaluate(async ({ webContents }, value) => {
    const previews = webContents
      .getAllWebContents()
      .filter((contents) => contents.getURL().startsWith('http://localhost:'));
    for (const preview of previews) {
      if (!preview.debugger.isAttached()) preview.debugger.attach();
      await preview.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value }],
      });
    }
  }, theme);
}

/**
 * The native preview view is not part of the window's page, so capture the
 * page and every child view, then draw the views over the page at their bounds.
 */
async function capture(app: ElectronApplication, page: Page, path: string): Promise<void> {
  const parts: Capture = await app.evaluate(async ({ BrowserWindow, WebContentsView }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) throw new Error('No window');
    const views = window.contentView.children.filter(
      (view): view is Electron.WebContentsView =>
        view instanceof WebContentsView && view.getVisible(),
    );
    return {
      window: (await window.webContents.capturePage()).toDataURL(),
      width: window.getContentBounds().width,
      views: await Promise.all(
        views.map(async (view) => ({
          ...view.getBounds(),
          image: (await view.webContents.capturePage()).toDataURL(),
        })),
      ),
    };
  });
  const png = await page.evaluate(async ({ window, width, views }: Capture) => {
    const load = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
          resolve(image);
        };
        image.onerror = reject;
        image.src = src;
      });
    const base = await load(window);
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas context');
    context.drawImage(base, 0, 0);
    const scale = base.width / width;
    for (const view of views) {
      const image = await load(view.image);
      context.drawImage(
        image,
        view.x * scale,
        view.y * scale,
        view.width * scale,
        view.height * scale,
      );
    }
    return canvas.toDataURL('image/png');
  }, parts);
  await writeFile(path, Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
}

const outputDir = join(process.cwd(), '.github/readme');
const size = { width: 1280, height: 800 };

/**
 * A home directory whose `~/code/disnodo` is a clone of this repository, with
 * a recipe that serves the preview fixture, and a bash with a short prompt.
 */
async function makeHome(): Promise<{ home: string; shell: string; project: string }> {
  const home = await mkdtemp(join(tmpdir(), 'disnodo-screenshots-'));
  await mkdir(join(home, 'code'));
  const project = join(home, 'code/disnodo');
  execFileSync('git', ['clone', '-q', '--no-hardlinks', process.cwd(), project]);
  await mkdir(join(project, '.disnodo'));
  await writeFile(
    join(project, '.disnodo/environment.json'),
    JSON.stringify({ run: viteCommand({ root: 'fixtures/preview-app' }) }),
  );
  // /etc/bash.bashrc may set a user@host title through PROMPT_COMMAND; clear it.
  await writeFile(join(home, 'rc'), "unset PROMPT_COMMAND\nPS1='\\[\\e[2m\\]\\W\\[\\e[0m\\] $ '\n");
  const shell = join(home, 'bash');
  await writeFile(
    shell,
    `#!/bin/sh\nexec /bin/bash --noprofile --rcfile '${join(home, 'rc')}' -i "$@"\n`,
  );
  await chmod(shell, 0o755);
  return { home, shell, project };
}

/** Makes the edits an agent might: a new message and a calmer hint, for the Changes view. */
async function editLikeAnAgent(home: string): Promise<void> {
  const root = join(home, '.disnodo/workspaces/disnodo');
  const [folder] = await readdir(root);
  if (!folder) throw new Error('No workspace folder');
  const app = join(root, folder, 'fixtures/preview-app');
  await writeFile(
    join(app, 'message.js'),
    "export const message = 'Preview toolbar, polished';\nexport const hint = 'Reload keeps your route';\n",
  );
  const css = await readFile(join(app, 'style.css'), 'utf8');
  await writeFile(
    join(app, 'style.css'),
    css.replace(
      'opacity: 0.7;\n  font-size: 0.875rem;',
      'opacity: 0.6;\n  font-size: 0.8125rem;\n  letter-spacing: 0.01em;',
    ),
  );
}

/** Drags the terminal and preview divider right, so log lines fit without wrapping. */
async function widenTerminal(page: Page): Promise<void> {
  const box = await page.getByRole('separator').last().boundingBox();
  if (!box) throw new Error('No pane divider');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, y, { steps: 10 });
  await page.mouse.up();
}

for (const theme of ['light', 'dark'] as const) {
  test(`README screenshots, ${theme}`, async () => {
    const { home, shell, project } = await makeHome();
    const launched = await launchApp(
      {
        HOME: home,
        SHELL: shell,
        HISTFILE: '/dev/null',
        DISNODO_WORKSPACES_DIR: join(home, '.disnodo/workspaces'),
      },
      { chromiumArgs: ['--force-device-scale-factor=2'] },
    );
    try {
      const { app, window: page } = launched;
      await app.evaluate(({ BrowserWindow }, { width, height }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(width, height);
      }, size);
      const added = await addProject(launched, project);
      await approveRecipe(page, added);
      await createWorkspace(page, added, 'Polish preview toolbar');
      await waitForPreview(page);
      await openTerminal(page);
      await useColorScheme(app, page, theme);
      await widenTerminal(page);
      await mkdir(outputDir, { recursive: true });

      await typeInTerminal(page, "git log -16 --format='%C(yellow)%h%C(reset) %<(62,trunc)%s'");
      await waitForTerminal(page, /toolbar \$ git log[\s\S]+toolbar \$/);
      // Let the cursor, fonts and the preview settle.
      await page.waitForTimeout(1000);
      await capture(app, page, join(outputDir, `workspace-${theme}.png`));

      await editLikeAnAgent(home);
      const changes = page.getByRole('tab', { name: /^Changes/ });
      await changes.click();
      await expect(changes).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByText('style.css').first()).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(1000);
      await capture(app, page, join(outputDir, `changes-${theme}.png`));
    } finally {
      await launched.close();
      await rm(home, { recursive: true, force: true });
    }
  });
}
