import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { accountCommands } from './agent-shim';
import { chords } from './keys';
import {
  answerConfirmations,
  askedConfirmations,
  openedInBrowser,
  quitApp,
  sameState,
} from './launch';
import { createAgentShim } from './agent-shim';
import { rowOf, runFromPalette, typeInTerminal, waitForTerminal } from './ui';
import { addProject, createRepo, launchWorkspace } from './workspace';

let home: string;
const defaults = () => ({
  CLAUDE_CONFIG_DIR: join(home, 'claude'),
  CODEX_HOME: join(home, 'codex'),
  GROK_HOME: join(home, 'grok'),
  AGY_TEST_HOME: join(home, 'agy'),
  ANTHROPIC_API_KEY: '',
});
const signInDefault = async (agent: string, who: string) => {
  await mkdir(join(home, agent), { recursive: true });
  await writeFile(join(home, agent, 'credential'), who);
};
test.beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'disnodo-cli-'));
});
test.afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const launch = (session: false | 'Terminal' = false) =>
  launchWorkspace(defaults(), { session, agents: { commands: accountCommands } });

const openAccounts = async (page: Page, agent: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agents' }).click();
  const head = page.getByRole('button', { name: new RegExp(`^${agent}`), expanded: false });
  const list = page.getByRole('region', { name: `${agent} accounts` });
  await expect(head.or(list)).toBeVisible();
  if (await head.isVisible()) await head.click();
  return list;
};
const closeSettings = (page: Page) => page.getByRole('button', { name: 'Close settings' }).click();
const add = async (page: Page, agent: string, who: string) => {
  const list = await openAccounts(page, agent);
  await list.getByRole('button', { name: 'Add account' }).click();
  await list.getByLabel('Code from the page').fill(who);
  await list.getByRole('button', { name: 'Send' }).click();
  await expect(list.getByRole('group')).toBeHidden();
  return list;
};
const startTask = async (page: Page, name: string) => {
  await page.keyboard.press(chords.newTask);
  await page.getByRole('textbox', { name: 'Prompt' }).fill(name);
  await page.getByRole('button', { name: 'Start task' }).click();
  await expect(rowOf(page, name)).toHaveAttribute('aria-current', 'true');
  await waitForTerminal(page, /status protocol supported/);
};
let asked = 0;
/** Read by the agent's own child process, so it is the identity the running agent has now. */
const expectRunsAs = async (page: Page, who: string) => {
  const mark = `check${asked++}`;
  await typeInTerminal(page, `sh echo "${mark}=$(cat $CLAUDE_CONFIG_DIR/credential)="`);
  await waitForTerminal(page, new RegExp(`${mark}=${who}=`));
};
const homesOf = (userData: string, agent: string) => {
  const folder = join(userData, 'accounts', agent);
  return existsSync(folder) ? readdirSync(folder) : [];
};

test('one account works as it did, with nothing new to choose', async () => {
  await signInDefault('claude', 'me@example.test');
  const launched = await launch();
  const { window: page, userDataDir } = launched;
  try {
    await page.keyboard.press(chords.newTask);
    await expect(page.getByRole('combobox', { name: 'Agent' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: /account$/ })).toHaveCount(0);
    await startTask(page, 'Only task');
    await expectRunsAs(page, 'me@example.test');
    await typeInTerminal(page, 'sh echo "home=$CLAUDE_CONFIG_DIR="');
    await waitForTerminal(page, new RegExp(`home=${join(home, 'claude')}=`));
    expect(existsSync(join(userDataDir, 'accounts'))).toBe(false);
  } finally {
    await launched.close();
  }
});

test('signs in for the first time, and says what went wrong when it fails', async () => {
  const launched = await launch();
  const { window: page, app, userDataDir } = launched;
  try {
    const list = await openAccounts(page, 'Claude Code');
    await expect(list.getByText('Not signed in')).toBeVisible();
    await list.getByRole('button', { name: 'Sign in to Account 1' }).click();
    const panel = list.getByRole('group', { name: 'Claude Code sign-in' });
    await expect(panel).toContainText('Finish in your browser');
    await expect(panel).not.toContainText('https://');
    await panel.getByRole('button', { name: 'Open page' }).click();
    await expect
      .poll(() => openedInBrowser(app))
      .toEqual([expect.stringMatching(/^https:\/\/sign-in\.example\.test\/claude/)]);
    await panel.getByLabel('Code from the page').fill('refuse');
    await page.keyboard.press('Enter');
    await expect(panel).toContainText('The sign-in did not finish.');
    await expect(panel).toContainText('Invalid code. Please try again.');
    await panel.getByRole('button', { name: 'Try again' }).click();
    await panel.getByLabel('Code from the page').fill('me@example.test');
    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await expect(list.getByText('me@example.test')).toBeVisible();
    await expect(list.getByText('Max')).toBeVisible();

    // An account that never signs in leaves nothing behind.
    await list.getByRole('button', { name: 'Add account' }).click();
    await expect(panel).toContainText('Finish in your browser');
    expect(homesOf(userDataDir, 'claude')).toHaveLength(1);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toBeHidden();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    expect(homesOf(userDataDir, 'claude')).toEqual([]);
    expect(await readFile(join(home, 'claude', 'credential'), 'utf8')).toBe('me@example.test');
  } finally {
    await launched.close();
  }
});

test('tasks keep the account they started with, through a switch, a restart and a reopen', async () => {
  await signInDefault('claude', 'me@example.test');
  const shim = await createAgentShim({ commands: accountCommands });
  const repo = await createRepo();
  const runs = sameState({ ...shim.env, ...defaults() });
  try {
    const first = await runs.launch();
    let page = first.window;
    await addProject(first, repo.root);
    const list = await add(page, 'Claude Code', 'work@example.test');
    await expect(list.getByRole('listitem').first()).toContainText('In use');
    await closeSettings(page);

    await startTask(page, 'Home task');
    await expectRunsAs(page, 'me@example.test');
    await page.keyboard.press(chords.newTask);
    await page.getByRole('combobox', { name: 'Claude Code account' }).click();
    await page.getByRole('option', { name: /^work@example.test/ }).click();
    await startTask(page, 'Work task');
    await expectRunsAs(page, 'work@example.test');
    await expect(page.getByTitle('Claude Code runs as work@example.test')).toBeVisible();
    // The first one runs beside it, unchanged.
    await rowOf(page, 'Home task').click();
    await expectRunsAs(page, 'me@example.test');
    await expect(page.getByTitle('Claude Code runs as me@example.test')).toBeVisible();

    const again = await openAccounts(page, 'Claude Code');
    await again.getByRole('button', { name: 'More for work@example.test' }).click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await expect(again.getByRole('alert')).toContainText('1 running session. Close it first.');
    await closeSettings(page);
    await quitApp(first);

    const second = await runs.launch();
    page = second.window;
    // The other account is active now, and each conversation still reopens as its own.
    await rowOf(page, 'Home task').click();
    await page.getByRole('button', { name: 'Reopen Claude Code' }).click();
    await expectRunsAs(page, 'me@example.test');
    await rowOf(page, 'Work task').click();
    await page.getByRole('button', { name: 'Reopen Claude Code' }).click();
    await expectRunsAs(page, 'work@example.test');
    await page.keyboard.press(chords.newTask);
    await expect(page.getByRole('combobox', { name: 'Claude Code account' })).toContainText(
      'work@example.test',
    );
    await runFromPalette(page, 'Use me@example', /Use me@example.test for Claude Code/);
    await expect(page.getByRole('combobox', { name: 'Claude Code account' })).toContainText(
      'me@example.test',
    );
    await quitApp(second);

    const third = await runs.launch();
    page = third.window;
    const last = await openAccounts(page, 'Claude Code');
    await answerConfirmations(third.app, 0);
    await last.getByRole('button', { name: 'More for work@example.test' }).click();
    await page.getByRole('menuitem', { name: 'Remove…' }).click();
    await expect(last.getByRole('listitem')).toHaveCount(1);
    expect(await askedConfirmations(third.app)).toEqual([
      'Remove work@example.test from Claude Code?',
    ]);
    expect(homesOf(third.userDataDir, 'claude')).toEqual([]);
    await closeSettings(page);
    // Never as someone else instead.
    await rowOf(page, 'Work task').click();
    await page.getByRole('button', { name: 'Reopen Claude Code' }).click();
    await expect(page.getByText('That Claude Code account was removed.')).toBeVisible();
  } finally {
    await runs.dispose();
    await repo.remove();
    await shim.remove();
  }
});

test('a task keeps the account shown when Start was pressed', async () => {
  await signInDefault('claude', 'me@example.test');
  const launched = await launch();
  const { window: page } = launched;
  try {
    await add(page, 'Claude Code', 'work@example.test');
    await closeSettings(page);
    await page.keyboard.press(chords.newTask);
    await page.getByRole('textbox', { name: 'Prompt' }).fill('Quick switch');
    await page.evaluate(() => {
      const create = document.querySelector<HTMLButtonElement>('button[type="submit"]');
      create?.click();
      // Before the new task's worktree is ready.
      void window.disnodo.accounts.state().then(({ agents }) => {
        const claude = agents.find(({ agent }) => agent === 'claude');
        return claude && window.disnodo.accounts.use('claude', claude.accounts[1]!.id);
      });
    });
    await expect(rowOf(page, 'Quick switch')).toHaveAttribute('aria-current', 'true');
    await waitForTerminal(page, /status protocol supported/);
    await expectRunsAs(page, 'me@example.test');
  } finally {
    await launched.close();
  }
});

test('an ended sign-in leads from the session to its account', async () => {
  await signInDefault('claude', 'me@example.test');
  const launched = await launch();
  const { window: page, app } = launched;
  try {
    await startTask(page, 'Expired');
    await typeInTerminal(page, 'state=blocked:kind=auth');
    await page.getByRole('button', { name: 'Sign in…' }).click();
    const list = page.getByRole('region', { name: 'Claude Code accounts' });
    await expect(list.getByText('me@example.test')).toBeVisible();
    await answerConfirmations(app, 0);
    await list.getByRole('button', { name: 'More for me@example.test' }).click();
    await page.getByRole('menuitem', { name: 'Sign in again…' }).click();
    await list.getByLabel('Code from the page').fill('me@example.test');
    await page.keyboard.press('Enter');
    await expect(list.getByRole('group')).toBeHidden();
    expect(await askedConfirmations(app)).toEqual(['Sign in to Claude Code again?']);
  } finally {
    await launched.close();
  }
});

test('every agent gets what its CLI can do, and no more', async () => {
  await signInDefault('agy', 'me@example.test');
  const launched = await launch();
  const { window: page, app } = launched;
  try {
    const codex = await add(page, 'Codex', 'work@example.test');
    await expect(codex.getByText('work@example.test')).toBeVisible();
    await codex.getByRole('button', { name: 'Use work@example.test' }).click();
    await expect(codex.getByRole('listitem').nth(1)).toContainText('In use');
    await closeSettings(page);

    const grok = await add(page, 'Grok Build', 'anyone');
    // Grok says only that it is signed in, so the developer names the account.
    await grok.getByRole('button', { name: 'More for Account 2' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.keyboard.type('Side project');
    await page.keyboard.press('Enter');
    await expect(grok.getByText('Side project')).toBeVisible();
    await closeSettings(page);

    const agy = await openAccounts(page, 'Antigravity');
    await expect(agy.getByText('me@example.test')).toBeVisible();
    await expect(agy.getByRole('button', { name: 'Add account' })).toHaveCount(0);
    await expect(agy).toContainText('one sign-in for the whole computer');
    await answerConfirmations(app, 0);
    await agy.getByRole('button', { name: 'More for me@example.test' }).click();
    await page.getByRole('menuitem', { name: 'Sign out…' }).click();
    await expect(agy.getByText('Not signed in')).toBeVisible();
    expect(await askedConfirmations(app)).toEqual(['Sign out of Antigravity?']);
    await closeSettings(page);

    await page.getByRole('button', { name: 'Usage', exact: true }).click();
    const usage = page.getByRole('dialog', { name: 'Usage' });
    await expect(
      usage.getByRole('region', { name: 'Codex, work@example.test' }).getByText('8% left'),
    ).toBeVisible();
    await usage
      .getByRole('region', { name: 'Antigravity' })
      .getByRole('button', { name: 'Sign in…' })
      .click();
    await expect(agy).toBeVisible();
  } finally {
    await launched.close();
  }
});
