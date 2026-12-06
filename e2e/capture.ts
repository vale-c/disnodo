import { writeFile } from 'node:fs/promises';
import type { ElectronApplication, Page } from '@playwright/test';

interface Capture {
  readonly window: string;
  readonly width: number;
  readonly views: readonly { x: number; y: number; width: number; height: number; image: string }[];
}

/**
 * Headless Chromium ignores `nativeTheme`, so emulate the media feature in the
 * window and in every preview page.
 */
export async function useColorScheme(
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
export async function capture(app: ElectronApplication, page: Page, path: string): Promise<void> {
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
