import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  focusNow,
  keyboardInTerminal,
  landed,
  newWorkspaceChord,
  visibleTerminal,
  withWorld,
  type World,
} from './docket-world';
import { slotChord } from './keys';
import { rowOf, startSession } from './sidebar-helpers';
import { waitForTerminal } from './terminal-helpers';

const plan = {
  workspaces: [
    [0, 'Alpha'],
    [0, 'Bravo'],
  ],
} as const;

/**
 * Git runs the post-checkout hook as part of `git worktree add` (githooks(5)), so `command` runs
 * in every workspace created from now on, while its creation is still under way.
 */
async function slowCreation({ repos }: World, command: string): Promise<void> {
  const hook = join(repos[0]!.root, '.git/hooks/post-checkout');
  await writeFile(hook, `#!/bin/sh\n${command}\n`);
  await chmod(hook, 0o755);
}

async function startCreating(page: Page, name: string): Promise<void> {
  await page.keyboard.press(newWorkspaceChord);
  await page.getByRole('textbox', { name: 'Workspace name' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Create workspace/ })).toBeDisabled();
}

async function typeAround(page: Page, rest: () => Promise<void>): Promise<void> {
  await visibleTerminal(page).locator('textarea').focus();
  await page.keyboard.type('echo ab');
  await rest();
  expect(await focusNow(page)).toEqual(keyboardInTerminal);
  await page.keyboard.type('cd');
  await page.keyboard.press('Enter');
  await waitForTerminal(page, /echo abcd\s*abcd/);
}

test('a creation the developer left for other work adds its row and changes nothing on screen', async () => {
  test.setTimeout(120_000);
  await withWorld(plan, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Terminal');
    await slowCreation(world, 'sleep 2');
    await startCreating(page, 'Slow');
    await page.keyboard.press(slotChord(1));
    await expect.poll(() => landed(page)).toBe('Alpha');

    await typeAround(page, async () => {
      await expect(rowOf(page, 'Slow')).toBeVisible({ timeout: 20_000 });
      expect(await landed(page)).toBe('Alpha');
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
    expect(await landed(page)).toBe('Alpha');

    // A second form for the same project is not the one that was waited at.
    await startCreating(page, 'Slower');
    await page.keyboard.press(slotChord(1));
    await page.keyboard.press(newWorkspaceChord);
    const name = page.getByRole('textbox', { name: 'Workspace name' });
    await name.fill('Draft');
    await expect(rowOf(page, 'Slower')).toBeVisible({ timeout: 20_000 });
    await expect(name).toHaveValue('Draft');
    await expect(name).toBeFocused();
  });
});

test('a creation the developer waits for selects its workspace', async () => {
  test.setTimeout(120_000);
  await withWorld(plan, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Terminal');
    await slowCreation(world, 'sleep 2');
    await startCreating(page, 'Slow');
    await expect.poll(() => landed(page), { timeout: 20_000 }).toBe('Slow');
    await expect(page.getByRole('form', { name: 'New workspace' })).toHaveCount(0);
  });
});

test('a creation that fails after its form is gone says so in the notice, with the name', async () => {
  test.setTimeout(120_000);
  await withWorld(plan, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Terminal');
    await slowCreation(world, 'sleep 2; exit 1');
    await startCreating(page, 'Doomed');
    await page.keyboard.press(slotChord(1));
    await expect.poll(() => landed(page)).toBe('Alpha');

    await typeAround(page, async () => {
      await expect(page.getByRole('alert').filter({ hasText: 'Doomed' })).toBeVisible({
        timeout: 20_000,
      });
      expect(await landed(page)).toBe('Alpha');
    });
    await expect(rowOf(page, 'Doomed')).toHaveCount(0);
  });
});

test('a creation that fails while the developer waits shows its error in the form, not the notice', async () => {
  test.setTimeout(120_000);
  await withWorld(plan, async (world) => {
    const { page } = world;
    await startSession(page, 'Alpha', 'Terminal');
    await slowCreation(world, 'sleep 1; exit 1');
    await startCreating(page, 'Doomed');
    const form = page.getByRole('form', { name: 'New workspace' });
    await expect(form.getByRole('alert')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('alert')).toHaveCount(1);
  });
});
