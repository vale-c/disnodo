import { expect, test } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { listSessions, rowOf } from './sidebar-helpers';
import { killSessions, terminalText, typeInTerminal } from './terminal-helpers';
import { launchWorkspace } from './workspace';

// `claude` is the status fixture: it reads lines and reports what it is told to.
test('an agent in a terminal delegates two tasks, follows them and sends a follow-up, and reaches nothing else', async () => {
  test.setTimeout(90_000);
  const shim = await createAgentShim();
  const launched = await launchWorkspace(shim.env);
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'disnodo new "Login fix" fix the login form');
    await typeInTerminal(page, 'disnodo new "Add tests" --agent claude add tests for login');
    await expect.poll(() => terminalText(page)).toMatch(/Started Add tests \[/);

    // Both show in the sidebar as work of their own, and the developer stays where they were.
    await expect(rowOf(page, 'Login fix')).toBeVisible();
    await expect(rowOf(page, 'Add tests')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Fixture work sessions' })).toBeVisible();
    const sessions = await listSessions(page);
    expect(sessions.filter((session) => session.agent === 'claude')).toHaveLength(2);

    // The delegate's screen, as `show` reads it, says when its TUI is up.
    await expect
      .poll(
        async () => {
          await typeInTerminal(page, 'clear; disnodo show "Login fix" --lines 3');
          return terminalText(page);
        },
        { timeout: 15_000, intervals: [1_000] },
      )
      .toContain('status protocol');
    // A follow-up reaches the delegate's own TUI; its question reaches the sidebar's attention.
    await typeInTerminal(page, 'disnodo send "Login fix" ask permission may I edit login.ts');
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
    await expect(rowOf(page, 'Add tests')).toHaveAttribute('data-needs', 'none');
    await typeInTerminal(page, 'clear; disnodo list');
    await expect
      .poll(() => terminalText(page))
      .toMatch(/Login fix \[waiting\] — approve: may I edit login\.ts/);
    await typeInTerminal(page, 'clear; disnodo show add-tests --lines 5');
    await expect.poll(() => terminalText(page)).toMatch(/Add tests \[\w+\][\s\S]*status protocol/);

    // Another terminal delegated nothing, so it reaches none of it.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+T' : 'Control+Shift+T');
    await expect.poll(async () => (await listSessions(page)).length).toBe(4);
    await expect.poll(() => terminalText(page)).toMatch(/^bash-[\d.]+\$\s*$/);
    await typeInTerminal(page, 'disnodo send "Login fix" y; disnodo list');
    await expect
      .poll(() => terminalText(page))
      .toMatch(/No work this terminal delegated is called Login fix[\s\S]*delegated nothing yet/);
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
    // Nor does a token this Disnodo did not hand out.
    await typeInTerminal(
      page,
      `clear; DISNODO_SESSION=${'0'.repeat(48)} disnodo send "Login fix" y`,
    );
    await expect.poll(() => terminalText(page)).toContain('not started by this Disnodo');
    // Nothing typed `y` into the delegate: it still waits.
    await page.waitForTimeout(1_000);
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
  } finally {
    await killSessions(launched.window);
    await launched.close();
    await shim.remove();
  }
});
