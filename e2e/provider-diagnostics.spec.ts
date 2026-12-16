import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace } from './workspace';

test('settings lists the agents as the login shell finds them, picks the default, and installs a missing one', async () => {
  const path = test.info().outputPath('bin');
  await mkdir(path, { recursive: true });
  const commands = {
    bash: '/bin/bash',
    cat: '/bin/cat',
    chmod: '/bin/chmod',
    dirname: '/usr/bin/dirname',
    git: '/usr/bin/git',
    ps: '/bin/ps',
    sh: '/bin/sh',
    sleep: '/bin/sleep',
  };
  await Promise.all(
    Object.entries(commands).map(([name, file]) => symlink(file, join(path, name))),
  );

  const launched = await launchWorkspace(
    { PATH: path },
    {
      agents: {
        commands: {
          grok: 'echo "Error: version unavailable" >&2; exit 1',
          opencode: 'echo "External CLI ran"',
          // The installer writes an agy stand-in beside the fake curl.
          curl: `echo "curl $*" >&2
agy="$(dirname "$0")/agy"
cat <<INSTALL
printf '#!/bin/sh\\necho 0.72.1\\n' > "$agy"
chmod +x "$agy"
INSTALL`,
        },
      },
    },
  );
  try {
    const { window } = launched;
    await waitForTerminal(window, /\$/);
    await typeInTerminal(window, 'opencode');
    await waitForTerminal(window, /External CLI ran/);

    const settings = window.getByRole('button', { name: 'Settings' });
    await settings.click();
    await window.getByRole('tab', { name: 'Agents' }).click();
    const list = window.getByRole('list', { name: 'Agents' });
    const item = (name: string) => list.getByRole('listitem').filter({ hasText: name });
    const badge = (name: string) => item(name).getByText('Default', { exact: true });

    await expect(item('Claude Code')).toContainText('2.1.337');
    await expect(badge('Claude Code')).toBeVisible();
    await expect(item('Claude Code')).toContainText(/disnodo-bin-\w+\/claude/);
    await expect(item('Codex')).toContainText('0.98.0');
    await expect(item('Grok Build')).toContainText('Unknown version');
    await item('Grok Build')
      .getByRole('button', { name: /Grok Build/ })
      .click();
    await expect(item('Grok Build')).toContainText(
      'grok --version exited with 1: Error: version unavailable',
    );
    await item('Grok Build').getByRole('button', { name: 'Make default' }).click();
    await expect(badge('Grok Build')).toBeVisible();
    await expect(badge('Claude Code')).toHaveCount(0);

    await expect(item('Antigravity')).toHaveCount(0);
    const notInstalled = window.getByRole('button', { name: /Show \d+ not installed/ });
    await notInstalled.click();
    await expect(list.locator(':scope > [role=listitem]')).toHaveCount(4);
    await expect(item('Antigravity')).toContainText(
      'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    );
    await item('Antigravity').getByRole('button', { name: 'Install' }).click();
    await waitForTerminal(window, /curl -fsSL https:\/\/antigravity\.google\/cli\/install\.sh/);
    await waitForTerminal(window, /Finished\. Back in Disnodo/);

    await settings.click();
    await window.getByRole('tab', { name: 'Agents' }).click();
    await window.getByRole('button', { name: 'Check again' }).click();
    await expect(item('Antigravity')).toContainText('0.72.1');
    await expect(item('Antigravity').getByRole('button', { name: 'Install' })).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
