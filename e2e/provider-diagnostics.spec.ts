import { expect, test } from '@playwright/test';
import { waitForTerminal } from './ui';
import { launchWorkspace } from './workspace';

test('settings lists the agents as the login shell finds them, picks the default, and installs a missing one', async () => {
  const launched = await launchWorkspace(
    // Without the developer's own agents on PATH.
    { PATH: '/usr/bin:/bin' },
    {
      agents: {
        commands: {
          droid: 'echo "Error: Node.js 20 or newer is required" >&2; exit 1',
          // Installs a stand-in qwen, so nothing is downloaded.
          npm: [
            'echo "npm $*"',
            'printf \'#!/bin/sh\\necho 0.72.1\\n\' > "$(dirname "$0")/qwen"',
            'chmod +x "$(dirname "$0")/qwen"',
          ].join('\n'),
        },
      },
      session: false,
    },
  );
  try {
    const { window } = launched;
    const settings = window.getByRole('button', { name: 'Settings' });
    await settings.click();
    const list = window.getByRole('list', { name: 'Agents' });
    const item = (name: string) => list.getByRole('listitem').filter({ hasText: name });
    const badge = (name: string) => item(name).getByText('Default', { exact: true });

    await expect(item('Claude Code')).toContainText('2.1.337');
    await expect(badge('Claude Code')).toBeVisible();
    await expect(item('Claude Code')).toContainText(/disnodo-bin-\w+\/claude/);
    await expect(item('Codex')).toContainText('0.98.0');
    await expect(item('Droid')).toContainText('Unknown version');
    await item('Droid')
      .getByRole('button', { name: /Droid/ })
      .click();
    await expect(item('Qwen Code')).toContainText(
      'qwen --version exited with 1: Error: Node.js 20 or newer is required',
    );
    await item('Qwen Code').getByRole('button', { name: 'Make default' }).click();
    await expect(badge('Qwen Code')).toBeVisible();
    await expect(badge('Claude Code')).toHaveCount(0);

    await expect(item('Qwen Code')).toHaveCount(0);
    const notInstalled = window.getByRole('button', { name: /Show \d+ not installed/ });
    await notInstalled.click();
    await expect(item('Grok Build')).toContainText('Not found');
    // The exact command shows before anything runs.
    await expect(item('Qwen Code')).toContainText('npm install -g @qwen-code/qwen-code');
    await item('Qwen Code').getByRole('button', { name: 'Install' }).click();
    await waitForTerminal(window, /npm install -g @qwen-code\/qwen-code/);
    await waitForTerminal(window, /Finished\. Back in Disnodo/);

    await settings.click();
    await notInstalled.click();
    await window.getByRole('button', { name: 'Check again' }).click();
    await expect(item('Qwen Code')).toContainText('0.72.1');
    await expect(item('Qwen Code').getByRole('button', { name: 'Install' })).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
