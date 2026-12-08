import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { waitForTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

// A missing agent installs from Settings by its vendor's own command, run in a terminal the
// developer watches; Check again then finds it without a restart. The stand-in npm installs a
// stand-in gemini, so nothing is downloaded.
test('a missing agent installs in a terminal, and Check again finds it', async () => {
  const shim = await createAgentShim(undefined, {
    npm: [
      'echo "npm $*"',
      'printf \'#!/bin/sh\\necho 0.72.1\\n\' > "$(dirname "$0")/gemini"',
      'chmod +x "$(dirname "$0")/gemini"',
      'echo "added 1 package"',
    ].join('\n'),
  });
  const app = await launchWorkspace(shim.env);
  try {
    const { window } = app;
    await window.getByRole('button', { name: 'Settings' }).click();
    const list = window.getByRole('list', { name: 'Agents' });
    const item = (name: string) => list.getByRole('listitem').filter({ hasText: name });

    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    // The exact command shows before anything runs.
    await expect(item('Gemini CLI')).toContainText('npm install -g @google/gemini-cli');
    await item('Gemini CLI').getByRole('button', { name: 'Install' }).click();

    await waitForTerminal(window, /npm install -g @google\/gemini-cli/);
    await waitForTerminal(window, /Finished\. Back in Disnodo/);

    await window.getByRole('button', { name: 'Settings' }).click();
    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    await window.getByRole('button', { name: 'Check again' }).click();
    await expect(item('Gemini CLI')).toContainText('0.72.1');
    await expect(item('Gemini CLI').getByRole('button', { name: 'Install' })).toHaveCount(0);
  } finally {
    await app.close();
    await shim.remove();
  }
});
