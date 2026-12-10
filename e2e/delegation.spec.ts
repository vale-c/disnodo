import { expect, test } from '@playwright/test';
import { chords } from './keys';
import { listSessions, rowOf, terminalText, typeInTerminal } from './ui';
import { launchWorkspace } from './workspace';

test('an agent in a terminal delegates two tasks, follows them and sends a follow-up, and reaches nothing else', async () => {
  test.setTimeout(90_000);
  const launched = await launchWorkspace();
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'disnodo new "Login fix" fix the login form');
    await typeInTerminal(page, 'disnodo new "Add tests" --agent claude add tests for login');
    await expect.poll(() => terminalText(page)).toMatch(/Started Add tests \[/);

    await expect(rowOf(page, 'Login fix')).toBeVisible();
    await expect(rowOf(page, 'Add tests')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Fixture work sessions' })).toBeVisible();
    const sessions = await listSessions(page);
    expect(sessions.filter((session) => session.agent === 'claude')).toHaveLength(2);

    await expect
      .poll(
        async () => {
          await typeInTerminal(page, 'clear; disnodo show "Login fix" --lines 3');
          return terminalText(page);
        },
        { timeout: 15_000, intervals: [1_000] },
      )
      .toContain('status protocol');
    await typeInTerminal(page, 'disnodo send "Login fix" ask permission may I edit login.ts');
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
    await expect(rowOf(page, 'Add tests')).toHaveAttribute('data-needs', 'none');
    await typeInTerminal(page, 'clear; disnodo list');
    await expect
      .poll(() => terminalText(page))
      .toMatch(/Login fix \[waiting\] — approve: may I edit login\.ts/);
    await typeInTerminal(page, 'clear; disnodo show add-tests --lines 5');
    await expect.poll(() => terminalText(page)).toMatch(/Add tests \[\w+\][\s\S]*status protocol/);

    await page.keyboard.press(chords.newTerminal);
    await expect.poll(async () => (await listSessions(page)).length).toBe(4);
    await expect.poll(() => terminalText(page)).toMatch(/^bash-[\d.]+\$\s*$/);
    await typeInTerminal(page, 'disnodo send "Login fix" y; disnodo list');
    await expect
      .poll(() => terminalText(page))
      .toMatch(/No work this terminal delegated is called Login fix[\s\S]*delegated nothing yet/);
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
    await typeInTerminal(
      page,
      `clear; DISNODO_SESSION=${'0'.repeat(48)} disnodo send "Login fix" y`,
    );
    await expect.poll(() => terminalText(page)).toContain('not started by this Disnodo');
    await page.waitForTimeout(1_000);
    await expect(rowOf(page, 'Login fix')).toHaveAttribute('data-needs', 'blocked');
  } finally {
    await launched.close();
  }
});
