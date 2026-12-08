import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, type LaunchedApp } from './launch';
import { quitApp } from './quit-helpers';
import { listSessions, rowOf, startSession } from './sidebar-helpers';
import { killSessions, terminalText, typeInTerminal, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, openTerminal } from './workspace';

// `claude` is the status fixture. `sh <command>` has it run a command as an agent runs a tool,
// with its terminal's environment, so `disnodo` speaks for the agent's own session.

const sessionRow = (page: Page, workspace: string, title: string) =>
  page
    .getByRole('list', { name: `${workspace} sessions` })
    .getByRole('listitem')
    .filter({ hasText: title })
    .getByRole('button')
    .first();

/** Shows the past session `title` of `workspace`, whose note offers to resume it or start anew. */
async function showPast(page: Page, workspace: string, title: string): Promise<void> {
  await rowOf(page, workspace).click();
  await sessionRow(page, workspace, title).click();
  await expect(page.getByRole('button', { name: /^Resume / })).toBeVisible();
}

/** Clears the screen, runs `command` through the fixture, and returns what it printed. */
async function viaAgent(page: Page, command: string, until: RegExp): Promise<string> {
  await typeInTerminal(page, `sh clear; ${command}`);
  return waitForTerminal(page, until).then(() => terminalText(page));
}

test('delegated work outlives a restart and is reached again only by the same agent session, resumed', async () => {
  test.setTimeout(180_000);
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs: LaunchedApp[] = [];
  let userDataDir: string | undefined;
  try {
    const first = await launchApp(shim.env, { keepUserData: true });
    runs.push(first);
    userDataDir = first.userDataDir;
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

    const second = await launchApp(shim.env, { keepUserData: true, userDataDir });
    runs.push(second);
    page = second.window;
    await expect(rowOf(page, 'Login fix')).toBeVisible();

    // A fresh agent session in the delegating workspace is not the session that delegated.
    await showPast(page, 'Lead', 'Parent agent');
    await openTerminal(page, 'Claude Code');
    await waitForTerminal(page, /status protocol supported/);
    expect(
      await viaAgent(page, 'disnodo list; disnodo send "Login fix" y', /No work this terminal/),
    ).toContain('This terminal has delegated nothing yet.');

    // Nor is a plain terminal there.
    await showPast(page, 'Lead', 'Parent agent');
    await openTerminal(page, 'Terminal');
    await waitForTerminal(page, /\$\s*$/);
    await typeInTerminal(page, 'clear; disnodo list; disnodo show "Login fix"');
    await waitForTerminal(page, /No work this terminal delegated is called Login fix/);
    expect(await terminalText(page)).toContain('This terminal has delegated nothing yet.');

    // The same session, resumed by its own id, reaches its delegate again.
    await showPast(page, 'Lead', 'Parent agent');
    await page.getByRole('button', { name: /^Resume / }).click();
    await waitForTerminal(page, /status protocol supported/);
    await typeInTerminal(page, 'args');
    await waitForTerminal(page, new RegExp(`args --resume ${parent!.resumeId}\\b`));
    // The delegate's agent did not survive the restart: it says so, and takes nothing typed.
    const listed = await viaAgent(page, 'disnodo list', /Login fix \[past\]/);
    expect(listed).toContain('ended with an earlier run of Disnodo');
    expect(
      await viaAgent(page, 'disnodo send "Login fix" y', /nothing can be sent to it until/),
    ).not.toContain('Sent to');
    expect(
      await viaAgent(page, 'disnodo wait "Login fix" --timeout 5; echo "exit $?"', /exit \d+/),
    ).toContain('exit 4');

    // Once the developer resumes the delegate, its session is the delegate again.
    await rowOf(page, 'Login fix').click();
    await page.getByRole('button', { name: /^Resume / }).click();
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
    for (const run of runs) {
      await killSessions(run.window);
      await run.close().catch(() => undefined);
    }
    if (userDataDir) await rm(userDataDir, { recursive: true, force: true });
    await shim.remove();
    await repo.remove();
  }
});
