import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { capture, useColorScheme } from './capture';
import { waitForPreview } from './preview-helpers';
import { testShellEnv } from './terminal-helpers';
import { launchWorkspace, viteCommand } from './workspace';

const out = join(process.env['HOME']!, '.cache/agent-work/panel-shots');

test('browser look, service', async () => {
  const launched = await launchWorkspace(testShellEnv, {
    repo: { app: true, recipe: { run: viteCommand() } },
    approve: true,
  });
  try {
    const { app, window: page } = launched;
    await waitForPreview(page);
    for (const theme of ['light', 'dark'] as const) {
      await useColorScheme(app, page, theme);
      await page.waitForTimeout(600);
      await capture(app, page, join(out, `browser-${theme}.png`));
    }
    await page.getByRole('button', { name: 'More preview actions' }).click();
    await page.waitForTimeout(300);
    await capture(app, page, join(out, `browser-menu-dark.png`));
  } finally {
    await launched.close();
  }
});

test('browser look, by hand', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<body style="font-family:sans-serif;padding:40px"><h1>Storybook-ish</h1><p>A server started in a terminal.</p></body>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const launched = await launchWorkspace(testShellEnv);
  try {
    const { app, window: page } = launched;
    await page.getByRole('tab', { name: /^Preview/ }).click();
    await page.waitForTimeout(400);
    await capture(app, page, join(out, `empty-light.png`));
    const address = page.getByRole('textbox', { name: 'Address' });
    await address.click();
    await address.pressSequentially(`localhost:${port}`);
    await capture(app, page, join(out, `typing-light.png`));
    await address.press('Enter');
    await expect(address).toHaveValue(`localhost:${port}`);
    await page.waitForTimeout(800);
    await capture(app, page, join(out, `byhand-light.png`));
  } finally {
    await launched.close();
    server.close();
  }
});
