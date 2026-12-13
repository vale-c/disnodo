import { appendFile, glob, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAgentShim } from './agent-shim';
import { launchApp, quitApp, sameState } from './launch';
import { listSessions, rowOf, runFromPalette, waitForTerminal } from './ui';
import { addProject, choose, createRepo } from './workspace';

async function standalone(page: Page, name: string) {
  const result = await page.evaluate(
    (title) => window.disnodo.workspaces.create(null, { name: title }),
    name,
  );
  if (!result.ok) throw new Error(result.error);
  await rowOf(page, name).click();
  return result.value;
}

test('moves a task from its row menu, after a cancellable interruption and a collision refusal', async () => {
  const shim = await createAgentShim();
  const repo = await createRepo();
  const runs = sameState(shim.env);
  try {
    const launched = await runs.launch();
    const { window: page } = launched;
    const project = await addProject(launched, repo.root);
    const task = await standalone(page, 'Exploration');
    await runFromPalette(page, 'Start Codex', /Start Codex/);
    await waitForTerminal(page, /status protocol supported/);
    await expect.poll(async () => (await listSessions(page))[0]?.resumeId).toBeDefined();
    const [session] = await listSessions(page);
    const conflictingFile = join(task.path, 'README.md');
    await writeFile(conflictingFile, 'Draft');

    const open = async () => {
      await rowOf(page, task.name).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to project' }).click();
    };
    const dialog = page.getByRole('dialog', { name: 'Move Exploration to project' });
    await open();
    await expect(dialog).toContainText('Open terminals and their jobs end.');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await listSessions(page))[0]?.status.kind).toBe('running');

    await open();
    await choose(page, 'Destination project', project.name);
    await dialog.getByRole('button', { name: 'Move to project' }).click();
    await expect(dialog.getByRole('alert')).toContainText('README.md');
    expect((await listSessions(page))[0]?.status.kind).toBe('running');
    expect(await readFile(conflictingFile, 'utf8')).toBe('Draft');

    await rename(conflictingFile, join(task.path, 'draft.md'));
    await dialog.getByRole('button', { name: 'Move to project' }).click();
    await expect(dialog).toBeHidden();
    const [moved] = await page.evaluate(() => window.disnodo.workspaces.list());
    expect(moved).toMatchObject({ id: task.id, name: task.name, projectId: project.id });
    expect(await readFile(join(moved!.path, 'draft.md'), 'utf8')).toBe('Draft');
    expect(await readFile(join(task.path, 'draft.md'), 'utf8')).toBe('Draft');

    const rollout = await glob('sessions/*/*/*/rollout-*.jsonl', { cwd: shim.codexHome }).next();
    if (rollout.done) throw new Error('The Codex stand-in saved no rollout');
    await appendFile(
      join(shim.codexHome, rollout.value),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'user_message', message: 'Keep my draft context' },
      }) + '\n',
    );

    await page.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(page, /status protocol supported/);
    expect((await listSessions(page))[0]).toMatchObject({
      id: session?.id,
      cwd: moved!.path,
      resumeId: session?.resumeId,
      status: { kind: 'running' },
    });
    expect((await shim.codexRuns()).at(-1)?.slice(-2)).toEqual(['--cd', moved!.path]);
    await runFromPalette(page, 'Hand off', /Hand off to/);
    await expect(page.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(
      /Keep my draft context/,
    );
    await page.keyboard.press('Escape');
    await quitApp(launched);

    const reopened = (await runs.launch()).window;
    await rowOf(reopened, task.name).click();
    await reopened.getByRole('button', { name: 'Reopen Codex' }).click();
    await waitForTerminal(reopened, /status protocol supported/);
    expect((await shim.codexRuns()).at(-1)?.slice(-2)).toEqual(['--cd', moved!.path]);
    expect((await listSessions(reopened))[0]).toMatchObject({
      id: session?.id,
      cwd: moved!.path,
      resumeId: session?.resumeId,
    });
  } finally {
    await runs.dispose();
    await repo.remove();
    await shim.remove();
  }
});

test('moves from the palette and hands a directory-bound conversation to the same provider', async () => {
  const config = test.info().outputPath('claude-config');
  const shim = await createAgentShim();
  const repo = await createRepo();
  const launched = await launchApp({ ...shim.env, CLAUDE_CONFIG_DIR: config });
  try {
    const { window: page } = launched;
    const project = await addProject(launched, repo.root);
    const task = await standalone(page, 'Prototype');
    await runFromPalette(page, 'Start Claude Code', /Start Claude Code/);
    await waitForTerminal(page, /status protocol supported/);
    const [before] = await listSessions(page);
    if (!before?.resumeId) throw new Error('Missing Claude Code resume ID');
    const folder = join(config, 'projects', task.path.replace(/[^a-z0-9]/gi, '-'));
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, `${before.resumeId}.jsonl`),
      JSON.stringify({
        cwd: task.path,
        sessionId: before.resumeId,
        type: 'user',
        message: { content: 'Keep the interface we discussed.' },
      }) + '\n',
    );

    await runFromPalette(page, 'Move to project', /Move to project/);
    await choose(page, 'Destination project', project.name);
    await page.getByRole('button', { name: 'Move to project' }).click();
    const handoff = page.getByRole('button', { name: 'Hand off to…' });
    await expect(handoff).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reopen Claude Code' })).toHaveCount(0);
    await handoff.click();
    await expect(page.getByRole('textbox', { name: 'Handoff note' })).toHaveValue(
      /Keep the interface/,
    );
    await choose(page, 'Receiving agent', 'Claude Code');
    await page.getByRole('button', { name: 'Start Claude Code', exact: true }).click();

    const [moved] = await page.evaluate(() => window.disnodo.workspaces.list());
    await expect
      .poll(async () =>
        (await listSessions(page)).map(({ cwd, status, workspaceId }) => [
          cwd,
          status.kind,
          workspaceId,
        ]),
      )
      .toEqual([
        [task.path, 'past', task.id],
        [moved!.path, 'running', task.id],
      ]);
  } finally {
    await launched.close();
    await repo.remove();
    await shim.remove();
  }
});
