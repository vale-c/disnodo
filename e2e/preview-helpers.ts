import { execFileSync } from 'node:child_process';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { PreviewState } from '../src/shared/preview';

/** Waits until the preview has finished loading a page and returns its state. */
export async function waitForPreview(page: Page): Promise<PreviewState> {
  let state: PreviewState | null = null;
  await expect
    .poll(
      async () => {
        state = await page.evaluate(() => window.disnodo.preview.state());
        return Boolean(state?.url?.startsWith('http://localhost:') && !state.loading);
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
      .find((contents) => contents.getURL().startsWith('http://localhost:'));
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
