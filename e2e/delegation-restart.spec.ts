import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { quitApp, sameState } from './launch';
import {
  listSessions,
  openTerminal,
  rowOf,
  startSession,
  terminalText,
  typeInTerminal,
  waitForTerminal,
} from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

const sessionRow = (page: Page, workspace: string, title: string) =>
  page
    .getByRole('list', { name: `${workspace} sessions` })
    .getByRole('listitem')
    .filter({ hasText: title })
    .getByRole('button')
    .first();

async function showPast(page: Page, workspace: string, title: string): Promise<void> {
  await rowOf(page, workspace).click();
  await sessionRow(page, workspace, title).click();
  await expect(page.getByRole('button', { name: /^Reopen / })).toBeVisible();
}

async function viaAgent(page: Page, command: string, until: RegExp): Promise<string> {
  await typeInTerminal(page, `sh clear; ${command}`);
  return waitForTerminal(page, until).then(() => terminalText(page));
}

test('delegated work outlives a restart and is reached again only by the same agent session, reopened', async () => {
  test.setTimeout(180_000);
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs = sameState(shim.env);
  try {
    const first = await runs.launch();
    let page = first.window;
    const project = await addProject(first, repo.root);
    await createWorkspace(page, project, 'Lead');
    await startSession(page, 'Lead', 'Claude Code');
    const [parent] = await listSessions(page);
    expect(parent?.resumeId).toBeDefined();
    await page.evaluate((id) => window.disnodo.terminal.rename(id, 'Parent agent'), parent!.id);
    await typeInTerminal(page, 'sh disnodo new "Login fix" fix the login form');
    await waitForTerminal(page, /Started Login fix \[/);
    await expect(rowOf(page, 'Login fix')).toBeVisible();
    await quitApp(first);

    page = (await runs.launch()).window;
    await expect(rowOf(page, 'Login fix')).toBeVisible();

    await showPast(page, 'Lead', 'Parent agent');
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);
    expect(
      await viaAgent(page, 'disnodo list; disnodo send "Login fix" y', /No work this terminal/),
    ).toContain('This terminal has delegated nothing yet.');

    await showPast(page, 'Lead', 'Parent agent');
    await openTerminal(page, 'Terminal');
    await waitForTerminal(page, /\$\s*$/);
    await typeInTerminal(page, 'clear; disnodo list; disnodo show "Login fix"');
    await waitForTerminal(page, /No work this terminal delegated is called Login fix/);
    expect(await terminalText(page)).toContain('This terminal has delegated nothing yet.');

    await showPast(page, 'Lead', 'Parent agent');
    await page.getByRole('button', { name: /^Reopen / }).click();
    await waitForTerminal(page, /status protocol supported/);
    // The same session, under its name: its delegated work is still its own.
    const reopened = (await listSessions(page)).find((s) => s.id === parent!.id);
    expect([reopened?.name, reopened?.status.kind]).toEqual(['Parent agent', 'running']);
    await typeInTerminal(page, 'args');
    await waitForTerminal(page, new RegExp(`args --resume ${parent!.resumeId}\\b`));
    const listed = await viaAgent(page, 'disnodo list', /Login fix \[past\]/);
    expect(listed).toContain('ended with an earlier run of Disnodo');
    expect(
      await viaAgent(page, 'disnodo send "Login fix" y', /nothing can be sent to it until/),
    ).not.toContain('Sent to');
    expect(
      await viaAgent(page, 'disnodo wait "Login fix" --timeout 5; echo "exit $?"', /exit \d+/),
    ).toContain('exit 4');

    await rowOf(page, 'Login fix').click();
    await page.getByRole('button', { name: /^Reopen / }).click();
    await waitForTerminal(page, /status protocol supported/);
    await rowOf(page, 'Lead').click();
    await expect
      .poll(async () => {
        await typeInTerminal(page, 'sh clear; disnodo list');
        await page.waitForTimeout(500);
        return terminalText(page);
      })
      .toMatch(/Login fix \[idle\]/);
    await typeInTerminal(page, 'sh clear; disnodo send "Login fix" state=working');
    await waitForTerminal(page, /Sent to Login fix\./);
    expect(await viaAgent(page, 'disnodo list', /Login fix \[\w+\]/)).toContain(
      'Login fix [working]',
    );
  } finally {
    await runs.dispose();
    await shim.remove();
    await repo.remove();
  }
});
