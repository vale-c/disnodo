import { expect, test } from '@playwright/test';
import { answerConfirmations, askedConfirmations } from './launch';
import { tree, typeInTerminal, waitForTerminal } from './ui';
import { launchWorkspace, viteCommand } from './workspace';

test('archiving a task with a dev server defaults to Cancel and stops the server on confirmation', async () => {
  const launched = await launchWorkspace(
    {},
    { repo: { app: true, recipe: { run: viteCommand() } }, approve: true, session: false },
  );
  try {
    const { app, window: page, workspace } = launched;
    const current = async () => (await page.evaluate(() => window.disnodo.workspaces.list()))[0];
    await expect
      .poll(async () => (await current())?.environment)
      .toMatchObject({ phase: 'running', page: { port: workspace.ports[0] } });

    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions;
        Object.assign(globalThis, { archiveConfirmation: options });
        return Promise.resolve({ response: options.defaultId ?? 0, checkboxChecked: false });
      };
    });
    const archive = tree(page).getByRole('button', { name: 'Archive Fixture work', exact: true });
    await archive.click();
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            (globalThis as { archiveConfirmation?: Electron.MessageBoxOptions })
              .archiveConfirmation ?? null,
        ),
      )
      .toMatchObject({
        message: 'Archive Fixture work with the dev server running?',
        detail: 'Running work will stop. Task files and saved conversations will be preserved.',
        buttons: ['Archive', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
    expect(await current()).toMatchObject({ archived: false, environment: { phase: 'running' } });

    await answerConfirmations(app, 0);
    await archive.click();
    await expect.poll(current).toMatchObject({ archived: true, environment: { phase: 'idle' } });
  } finally {
    await launched.close();
  }
});

test('a background command needs confirmation, and an idle shell archives without it', async () => {
  const launched = await launchWorkspace();
  try {
    const { app, window: page } = launched;
    await typeInTerminal(page, 'sleep 120 &');
    await waitForTerminal(page, /\[1\] \d+/);
    const archive = tree(page).getByRole('button', { name: 'Archive Fixture work', exact: true });

    await answerConfirmations(app, 1);
    await archive.click();
    await expect
      .poll(() => askedConfirmations(app))
      .toEqual(['Archive Fixture work with a background command running?']);

    await typeInTerminal(page, 'kill %1; wait %1; printf "%s%s\\n" SHELL_ IDLE');
    await waitForTerminal(page, /SHELL_IDLE/);
    await answerConfirmations(app, 1);
    await archive.click();
    await expect(page.getByRole('button', { name: 'Restore task' })).toBeVisible();
    expect(await askedConfirmations(app)).toEqual([]);
  } finally {
    await launched.close();
  }
});
