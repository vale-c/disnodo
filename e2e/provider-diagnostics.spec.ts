import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchWorkspace } from './workspace';

// Settings lists every agent Disnodo knows, as the login shell finds it: the installed with
// their version, a broken one as unknown with what it said, and the missing with the fix.
test('settings shows which agents are installed, their versions and what is missing', async () => {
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
    const table = window.getByRole('table', { name: 'Agent providers' });
    const row = (name: string) => table.getByRole('row').filter({ hasText: name });

    await expect(row('Claude Code')).toContainText('2.1.337');
    await expect(row('Claude Code')).toContainText(/disnodo-bin-\w+\/claude/);
    await expect(row('Codex')).toContainText('0.98.0');
    await expect(row('Gemini CLI')).toContainText('Unknown');
    await expect(row('Gemini CLI')).toContainText(
      'gemini --version exited with 1: Error: Node.js 20 or newer is required',
    );
    // Native status and resume for Claude Code; a basic agent has neither.
    await expect(row('Claude Code').getByRole('img', { name: 'Yes' })).toHaveCount(3);
    await expect(row('Gemini CLI').getByRole('img', { name: 'No' })).toHaveCount(2);
    await expect(row('Gemini CLI')).toContainText('No wait');

    await expect(row('Kiro')).toHaveCount(0);
    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    await expect(row('Kiro')).toContainText('Not found');
    await expect(row('Kiro')).toContainText("kiro-cli is not on your login shell's PATH.");
    await expect(
      window.getByText(
        'Install it, or add its folder to PATH in your shell profile, then restart Disnodo.',
      ),
    ).toBeVisible();
  } finally {
    await app.close();
    await shim.remove();
    await rm(bin, { recursive: true, force: true });
  }
});
