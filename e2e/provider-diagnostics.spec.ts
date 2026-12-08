import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchWorkspace } from './workspace';

// Settings lists every agent Disnodo knows, as the login shell finds it: the installed with
// their version, a broken one as unknown with what it said, and the missing with the fix.
test('settings lists the agents, their versions and what is missing, and picks the default', async () => {
  const shim = await createAgentShim();
  const bin = await mkdtemp(join(tmpdir(), 'disnodo-broken-'));
  await writeFile(
    join(bin, 'gemini'),
    '#!/bin/sh\necho "Error: Node.js 20 or newer is required" >&2\nexit 1\n',
  );
  await chmod(join(bin, 'gemini'), 0o755);
  // A PATH without the developer's own agents, so the missing ones are missing everywhere.
  const app = await launchWorkspace(
    { ...shim.env, PATH: `${bin}:/usr/bin:/bin` },
    { terminal: false },
  );
  try {
    const { window } = app;
    await window.getByRole('button', { name: 'Settings' }).click();
    const list = window.getByRole('list', { name: 'Agents' });
    const item = (name: string) => list.getByRole('listitem').filter({ hasText: name });

    await expect(item('Claude Code')).toContainText('2.1.337');
    const badge = (name: string) => item(name).getByText('Default', { exact: true });
    await expect(badge('Claude Code')).toBeVisible();
    await expect(item('Codex')).toContainText('0.98.0');
    await expect(item('Gemini CLI')).toContainText('Unknown version');

    // An agent opens to how it starts, and says where it was found or what went wrong.
    await expect(item('Claude Code')).toContainText(/disnodo-bin-\w+\/claude/);
    await item('Gemini CLI')
      .getByRole('button', { name: /Gemini CLI/ })
      .click();
    await expect(item('Gemini CLI')).toContainText(
      'gemini --version exited with 1: Error: Node.js 20 or newer is required',
    );
    await item('Gemini CLI').getByRole('button', { name: 'Make default' }).click();
    await expect(badge('Gemini CLI')).toBeVisible();
    await expect(badge('Claude Code')).toHaveCount(0);

    await expect(item('Kiro')).toHaveCount(0);
    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    // One Disnodo can install shows its command; one it can't says what is missing.
    await expect(item('Kiro').getByRole('button', { name: 'Install' })).toBeVisible();
    await expect(item('Kiro')).toContainText('curl -fsSL https://cli.kiro.dev/install | bash');
    await expect(item('Grok Build')).toContainText('Not found');
    await expect(item('Grok Build')).toContainText("grok is not on your login shell's PATH.");
    await expect(
      window.getByText(
        'Install it, or add its folder to PATH in your shell profile, then choose Check again.',
      ),
    ).toBeVisible();
  } finally {
    await app.close();
    await shim.remove();
    await rm(bin, { recursive: true, force: true });
  }
});
