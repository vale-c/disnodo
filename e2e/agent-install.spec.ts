import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { waitForTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

// A missing agent installs from Settings by its vendor's own command, run in a terminal the
// developer watches; Check again then finds it without a restart. The stand-in npm installs a
// stand-in qwen, so nothing is downloaded.
test('a missing agent installs in a terminal, and Check again finds it', async () => {
  const shim = await createAgentShim(undefined, {
    npm: [
      'echo "npm $*"',
      'printf \'#!/bin/sh\\necho 0.72.1\\n\' > "$(dirname "$0")/qwen"',
      'chmod +x "$(dirname "$0")/qwen"',
      'echo "added 1 package"',
    ].join('\n'),
  });
  // A PATH without the developer's own agents, so the one installed here is missing to begin with.
  const app = await launchWorkspace({ ...shim.env, PATH: '/usr/bin:/bin' });
  try {
    const { window } = app;
    await window.getByRole('button', { name: 'Settings' }).click();
    const list = window.getByRole('list', { name: 'Agents' });
    const item = (name: string) => list.getByRole('listitem').filter({ hasText: name });

    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    // The exact command shows before anything runs.
    await expect(item('Qwen Code')).toContainText('npm install -g @qwen-code/qwen-code');
    await item('Qwen Code').getByRole('button', { name: 'Install' }).click();

    await waitForTerminal(window, /npm install -g @qwen-code\/qwen-code/);
    await waitForTerminal(window, /Finished\. Back in Disnodo/);

    await window.getByRole('button', { name: 'Settings' }).click();
    await window.getByRole('button', { name: /Show \d+ not installed/ }).click();
    await window.getByRole('button', { name: 'Check again' }).click();
    await expect(item('Qwen Code')).toContainText('0.72.1');
    await expect(item('Qwen Code').getByRole('button', { name: 'Install' })).toHaveCount(0);
  } finally {
    await app.close();
    await shim.remove();
  }
});
