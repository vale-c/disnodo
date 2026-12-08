import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ElectronApplication, Page } from '@playwright/test';
import { waitForPreview } from './preview-helpers';
import type { LaunchedWorkspace } from './workspace';

/** A page with a card to point at, and text its script fills with terminal escapes. */
export const page = `<!doctype html>
<title>Plans</title>
<style>
  body { margin: 0; padding: 24px; font: 15px system-ui; background: #f4f5f7; color: #1d2026; }
  .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 16px; }
  .card { padding: 20px; border-radius: 12px; background: white; box-shadow: 0 1px 3px #0002; }
  .price { font-size: 28px; font-weight: 700; margin: 8px 0 16px; }
  .cta { padding: 8px 14px; border: 0; border-radius: 8px; background: #2563eb; color: white; }
  @media (prefers-color-scheme: dark) {
    body { background: #16181d; color: #e8eaef; }
    .card { background: #22252c; box-shadow: none; }
  }
</style>
<main class="plans">
  <section class="card">
    <h2>Free</h2><p class="price">$0</p><button class="cta">Current plan</button>
  </section>
  <section class="card" data-inspector-relative-path="src/Plans.tsx" data-inspector-line="18">
    <h2>Pro</h2><p class="price">$12</p><button id="upgrade" class="cta primary">Upgrade now</button>
  </section>
  <p id="hostile" class="note"></p>
</main>
<script>
  document.getElementById('hostile').textContent =
    'before\\x1b[201~\\x03echo escaped\\r\\n\\x1b]0;title\\x07\\u009b31m after';
</script>`;

export async function serve(): Promise<{ server: Server; port: number }> {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(page);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, port: (server.address() as AddressInfo).port };
}

/** The pointer over the element `selector` picks in the preview, as a person moves and clicks. */
export async function pointAt(
  app: ElectronApplication,
  selector: string,
  click: boolean,
): Promise<void> {
  await app.evaluate(
    async ({ webContents }, { selector, click }) => {
      const preview = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('http://localhost:'));
      if (!preview) throw new Error('No preview page');
      const rect = (await preview.executeJavaScript(
        `JSON.parse(JSON.stringify(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()))`,
      )) as { x: number; y: number; width: number; height: number };
      // The page's CSS pixels are scaled into the view when a wide viewport is fitted.
      const zoom = preview.getZoomFactor();
      const x = Math.round((rect.x + rect.width / 2) * zoom);
      const y = Math.round((rect.y + rect.height / 2) * zoom);
      preview.sendInputEvent({ type: 'mouseMove', x, y });
      if (!click) return;
      preview.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      preview.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    },
    { selector, click },
  );
}

export async function openPage(launched: LaunchedWorkspace, port: number): Promise<Page> {
  const { window } = launched;
  await window.getByRole('tab', { name: /^Preview/ }).click();
  const address = window.getByRole('textbox', { name: 'Address' });
  await address.fill(String(port));
  await address.press('Enter');
  await waitForPreview(window);
  return window;
}
