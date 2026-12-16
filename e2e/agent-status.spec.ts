import { expect, test, type Page } from '@playwright/test';
import { statusAgentCommand } from './agent-shim';
import { chords } from './keys';
import { rowOf, typeInTerminal, waitForTerminal } from './ui';
import { createWorkspace, launchWorkspace } from './workspace';

const sessions = (page: Page) =>
  page.getByRole('list', { name: 'Fixture work terminals' }).getByRole('listitem');
const sessionRow = (page: Page) => sessions(page).first();
const workspaceRow = (page: Page) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: /Fixture work/ })
    .first();
const needMarks = (page: Page) => workspaceRow(page).getByRole('img', { name: /approve/ });

test('an agent sees status support, and what it reports reaches the sidebar and outlives a reload', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { window: page } = launched;
    // One conversation is the task's own row, marked with its agent.
    await expect(workspaceRow(page).getByRole('img', { name: 'Claude Code' })).toBeVisible();
    await expect(sessions(page)).toHaveCount(0);
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await typeInTerminal(page, 'state=blocked:kind=permission:app=fixture');
    await expect(workspaceRow(page)).toContainText('approve');
    await expect(workspaceRow(page)).toContainText('needs approval');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'blocked');
    await expect(needMarks(page)).toHaveAccessibleName('approve');

    await typeInTerminal(page, 'state=working:progress=40');
    await expect(workspaceRow(page)).toContainText('working 40%');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').waitFor();
    await expect(workspaceRow(page)).toContainText('working 40%');
  } finally {
    await launched.close();
  }
});

test('a report does not move the tasks below', async () => {
  const launched = await launchWorkspace({}, { session: 'Claude Code' });
  try {
    const { window: page, project } = launched;
    await createWorkspace(page, project, 'Below');
    await typeInTerminal(page, 'after 4000 state=blocked:kind=permission:app=fixture');
    // With a second terminal, the row has no agent logo to keep its second line open.
    await page.keyboard.press(chords.newTerminal);
    await expect(sessions(page)).toHaveCount(2);
    const below = rowOf(page, 'Below');
    await below.click();
    await expect(sessions(page)).toHaveCount(0);
    const before = await below.boundingBox();
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');

    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'blocked');
    expect(await below.boundingBox()).toEqual(before);
  } finally {
    await launched.close();
  }
});

test('a report from a program the user typed raises nothing and shows nothing', async () => {
  const launched = await launchWorkspace();
  try {
    const { window: page } = launched;
    const row = sessionRow(page);
    await typeInTerminal(page, statusAgentCommand);
    await waitForTerminal(page, /status protocol \w+/);

    await typeInTerminal(page, 'after 1500 state=blocked:kind=permission:app=fixture');
    await page.keyboard.press(chords.newTerminal);
    await expect(sessions(page)).toHaveCount(2);
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.disnodo.terminal.list())).flatMap(({ programs }) =>
          programs.map(({ source, state }) => [source, state]),
        ),
      )
      .toEqual([['unverified', 'blocked']]);

    await expect(row).not.toContainText('approv');
    await expect(workspaceRow(page)).not.toContainText('approv');
    await expect(workspaceRow(page)).toHaveAttribute('data-needs', 'none');
    await expect(page.locator('aside svg[data-state="attention"]')).toHaveCount(0);
    await expect(page.locator('aside svg[data-state="paused"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Next request/ })).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
