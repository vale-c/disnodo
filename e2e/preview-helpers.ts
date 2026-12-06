import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { PreviewState } from '../src/shared/preview';

/** A private copy of the preview fixture, so tests can edit it and find its server. */
export async function copyFixture(): Promise<{ root: string; remove: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), 'disnodo-fixture-'));
  await cp(join(process.cwd(), 'fixtures/preview-app'), root, { recursive: true });
  return { root, remove: () => rm(root, { recursive: true, force: true }) };
}

/** Waits until the preview has finished loading a page and returns its state. */
export async function waitForPreview(page: Page): Promise<PreviewState> {
  let state: PreviewState | null = null;
  await expect
    .poll(
      async () => {
        state = await page.evaluate(() => window.disnodo.preview.state());
        return Boolean(state?.url?.startsWith('http://127.0.0.1:') && !state.loading);
      },
      { message: 'preview never loaded', timeout: 30_000 },
    )
    .toBe(true);
  return state!;
}

/** Evaluates `source` inside the preview page. */
export function evaluateInPreview<T>(app: ElectronApplication, source: string): Promise<T> {
  return app.evaluate(async ({ webContents }, script) => {
    const preview = webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith('http://127.0.0.1:'));
    if (!preview) throw new Error('No preview page');
    return (await preview.executeJavaScript(script)) as T;
  }, source);
}

export function previewVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) => {
    const views = BrowserWindow.getAllWindows()[0]?.contentView.children ?? [];
    return views.some((view) => view.getVisible());
  });
}

/** PIDs of processes whose command line mentions `text`. */
export function processesMentioning(text: string): number[] {
  try {
    return execFileSync('pgrep', ['-f', text], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}
