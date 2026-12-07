import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { burst, slotChord } from './keys';
import { launchApp, type LaunchedApp } from './launch';
import { paletteChord, rowOf, startSession, tree, workspaceRows } from './sidebar-helpers';
import { killSessions, terminalText, waitForTerminal } from './terminal-helpers';
import { addProject, createRepo, createWorkspace, type FixtureRepo } from './workspace';
import type { ProjectInfo, WorkspaceInfo } from '../src/shared/workspace';

// Keys typed straight after a switch must reach the workspace switched to, never
// the shell that was left: a fast typist would otherwise run commands in the wrong
// worktree.

interface Slots {
  readonly launched: LaunchedApp;
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly projects: readonly ProjectInfo[];
  readonly made: ReadonlyMap<string, WorkspaceInfo>;
}

interface Plan {
  readonly projects: number;
  readonly workspaces: readonly (readonly [project: number, name: string])[];
}

async function withSlots(plan: Plan, body: (slots: Slots) => Promise<void>): Promise<void> {
  const shim = await createAgentShim();
  const repos: FixtureRepo[] = [];
  let launched: LaunchedApp | undefined;
  try {
    for (let index = 0; index < plan.projects; index++) repos.push(await createRepo());
    launched = await launchApp(shim.env);
    const { app, window: page } = launched;
    const projects: ProjectInfo[] = [];
    for (const repo of repos) projects.push(await addProject(launched, repo.root));
    const made = new Map<string, WorkspaceInfo>();
    for (const [index, name] of plan.workspaces) {
      const project = projects[index];
      if (!project) throw new Error(`no project ${index}`);
      made.set(name, await createWorkspace(page, project, name));
    }
    await expect(rows(page)).toHaveCount(plan.workspaces.length);
    await body({ launched, app, page, projects, made });
  } finally {
    try {
      await killSessions(launched?.window);
      await launched?.close();
    } finally {
      await shim.remove();
      await Promise.all(repos.map((repo) => repo.remove()));
    }
  }
}

const rows = (page: Page) => tree(page).locator(`${workspaceRows}:not([data-archived])`);

const focusNow = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    const terminal = element?.closest('[data-testid="terminal"]');
    return {
      element: element?.tagName.toLowerCase() ?? 'none',
      inTerminal: Boolean(terminal),
      terminalVisible: terminal?.checkVisibility() ?? false,
      terminalText: terminal?.querySelector('.xterm-rows')?.textContent ?? '',
    };
  });

test('keys typed straight after a jump never reach the terminal that was left', async () => {
  await withSlots(
    {
      projects: 1,
      workspaces: [
        [0, 'First'],
        [0, 'Second'],
        [0, 'Empty'],
        [0, 'Gone'],
      ],
    },
    async ({ app, launched, page, made, projects }) => {
      await startSession(page, 'First', 'Terminal');
      await page.keyboard.type('echo tag-first\n');
      await waitForTerminal(page, /tag-first\s*tag-first/);
      await startSession(page, 'Second', 'Terminal');
      await page.keyboard.type('echo tag-second\n');
      await waitForTerminal(page, /tag-second\s*tag-second/);

      const toFirst = async () => {
        await page.keyboard.press(slotChord(1));
        await expect.poll(async () => (await focusNow(page)).terminalText).toContain('tag-first');
      };
      // A hidden terminal is not repainted, so what First received shows once it is back
      // on screen. The sentinel proves the screen was read after that repaint.
      const firstReceived = async (sentinel: string) => {
        await toFirst();
        await page.keyboard.type(sentinel);
        await waitForTerminal(page, new RegExp(sentinel));
        return terminalText(page);
      };

      await toFirst();
      await burst(page, 2, 'qqa');
      await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'true');
      await waitForTerminal(page, /tag-second\s*\S*\$ qqa/);
      expect(await focusNow(page)).toMatchObject({ element: 'textarea', terminalVisible: true });
      expect(await firstReceived('back-a')).not.toContain('qq');

      // Empty has no session, so nothing takes focus from the terminal that is hidden.
      await burst(page, 3, 'qqb');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-b')).not.toContain('qq');

      // The palette's route to the same workspace, with the letters behind Enter.
      await page.keyboard.press(paletteChord);
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('Workspace: Empty');
      await expect(palette.getByRole('option')).toHaveCount(1);
      await burst(page, 'Enter', 'qqp');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-p')).not.toContain('qq');

      // A slot key over the open palette closes it for good: Enter behind the key runs nothing.
      await page.keyboard.press(paletteChord);
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('Archive');
      await expect(palette.getByRole('option').first()).toContainText('Archive workspace');
      await burst(page, 3, 'Enter');
      await expect(rows(page).nth(2)).toHaveAttribute('aria-current', 'true');
      await expect(palette).toBeHidden();
      await page.waitForTimeout(300);
      await expect(rows(page)).toHaveCount(4);
      expect((await focusNow(page)).element).toBe('body');

      await rm(
        join(launched.userDataDir, 'workspaces', projects[0]!.name, made.get('Gone')!.branch),
        { recursive: true },
      );
      await app.evaluate(({ app: electron, BrowserWindow }) => {
        electron.emit('browser-window-focus', {}, BrowserWindow.getAllWindows()[0]);
      });
      await expect(rowOf(page, 'Gone')).toContainText('missing');
      await toFirst();
      await burst(page, 4, 'qqc');
      await expect(rows(page).nth(3)).toHaveAttribute('aria-current', 'true');
      expect((await focusNow(page)).inTerminal).toBe(false);
      expect(await firstReceived('back-c')).not.toContain('qq');
    },
  );
});
