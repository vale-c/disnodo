import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { PreviewState } from '../src/shared/preview';
import { openDockTab } from './ui';

/** The preview loads only once it has a place on screen, so this shows its tab first. */
export async function waitForPreview(page: Page): Promise<PreviewState> {
  const tab = page.getByRole('tab', { name: /^Browser/ });
  // The panel can render a moment after the workspace does, and the dock may be closed.
  await tab.waitFor({ state: 'attached' });
  const closed = await page.getByRole('button', { name: /^Show dock/ }).isVisible();
  if (closed || (await tab.getAttribute('aria-selected')) !== 'true') await showPreviewTab(page);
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

export async function showPreviewTab(page: Page): Promise<void> {
  await openDockTab(page, 'Browser');
}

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
